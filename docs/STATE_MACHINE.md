# Booking and payment transitions

Booking and payment are separate state machines. Payment capture is not evidence
that a service has started, and cancellation is not evidence a refund completed.
HTTP actors come from JWT authentication; transition handlers also check ownership.

```mermaid
stateDiagram-v2
    [*] --> pending: validated booking creation
    pending --> booked: verified capture before expiry / provider COD acceptance
    pending --> confirmed: provider COD acceptance
    pending --> expired: stale online hold / late capture / unanswered cash request
    pending --> cancelled: participant cancellation
    booked --> confirmed: provider
    booked --> in_progress: provider + arrival code
    confirmed --> in_progress: provider + arrival code
    in_progress --> completed: provider + completion code
    booked --> cancelled: authorized cancellation
    confirmed --> cancelled: authorized cancellation
    in_progress --> cancelled: admin
    booked --> no_show: participant after time gate
    confirmed --> no_show: participant after time gate
```

| Actor | Permitted transitions | Additional gates |
| --- | --- | --- |
| Customer | pending/booked/confirmed -> cancelled; booked/confirmed -> no_show | Must own booking; no-show at least 20 minutes after start |
| Provider | pending -> booked/confirmed/cancelled; booked -> confirmed/in_progress/cancelled/no_show; confirmed -> in_progress/cancelled/no_show; in_progress -> completed | Must be assigned; service start not more than 15 minutes early; arrival/completion code; accepted online booking must be paid |
| Admin | pending/booked/confirmed/in_progress -> cancelled | Admin JWT role; refund policy still applies |
| Verified payment service | pending -> booked, or pending -> expired on late capture | Stored order/amount/INR/captured-state binding, schedule lock, unexpired hold and no conflicting reservation |
| Reconciler | pending unpaid online -> expired | Expired hold, no recorded capture |
| Booking automation | pending cash request -> expired | No provider reply within 24 hours, or 15 minutes before the start; offers a replacement provider |

Completed, cancelled, expired and no-show bookings cannot be revived through status
updates. The dedicated unpaid-release endpoint accepts pending/expired/cancelled
online intents without a recorded capture, sets cancelled and releases the hold;
this is terminal intent cleanup, not revival. Late capture retains the terminal
status, records the money, and requests a full refund.

Times use Asia/Kolkata. A provider cannot cancel an accepted booking within two
hours of start. Customer cancellation of an accepted paid booking within two hours
requests 80%; otherwise cancellation requests 100%. Customer-reported no-show
requests 100%; provider-reported no-show does not automatically refund. These are
current application policies, not universal payment-provider rules.

The customer can move a pending, booked or confirmed booking instead of cancelling it.
It stays the same row: status, price, payment and codes don't change, so no refund is
involved. The new time passes the same checks as a new booking, within the next 14 days.
A booking moves twice at most. An accepted one can't be moved in its last two hours, which
would be a way around the late cancellation charge, nor to a time less than two hours away,
when the provider could no longer cancel. A moved request gets a fresh 24 hours for an
answer, and its reminders are sent again. Accepting with `seen_date` and `seen_start_time`
is refused when the customer has moved the booking since.

Days off (`provider_date_exceptions`) close a day to new and moved bookings. They never
cancel one: jobs already booked stay until somebody cancels them.

Five wrong arrival or completion codes lock code entry for 15 minutes, doubling with
each further five up to a day. The count is committed even though the request fails.
A new completion code from the customer clears the lock.

Every insert and every change of `status`, `payment_status` or start time is appended to
`booking_events` by a database trigger, so no code path can change a booking without
leaving a trace. `GET /api/bookings/:id/timeline` returns it to the two participants
and administrators; anyone else gets the same 404 as for a booking that doesn't exist.

## Financial states

| Trigger | Financial transition |
| --- | --- |
| Create booking | pending |
| Verified capture | pending -> paid |
| Late capture / eligible paid cancellation | paid -> refund_pending with durable refund intent in same transaction |
| Provider completes COD service | pending -> paid |
| Provider-reported no-show, 24 hours later | escrow released to the provider less commission, unless a dispute is open |
| Gateway refund pending | refund_pending |
| Gateway refund failed | refund_failed; requires reconciliation/operator review |
| Gateway processed, partial amount | partially_refunded if no other intent remains outstanding |
| Gateway processed, full amount | refunded |

Failed payment-attempt webhooks do not overwrite captured payment or release a
valid hold. A previously recorded capture is returned unchanged on replay, even
if a later authoritative gateway fetch reports it refunded. The unique payment ID
and booking lock prevent a second capture from silently overwriting the first.

Refund intents: `pending -> submitting -> processing/processed/failed`; an ambiguous
submission becomes `unknown` when later receipt lookup finds no result. Discovery
of a matching gateway refund reconciles submitting/unknown. `processed` is terminal
in the synchronizer. Only pending may submit, using an atomic compare-and-set.

## Lock order

Creation: provider/day advisory lock -> schedule checks -> insert -> commit.
Mutations/finalization/refund sync: provider/day advisory lock -> booking row lock
-> financial/transition checks -> changes -> commit. Chat locks its booking row
before allocating a persisted message ID; it never acquires a schedule lock.
Moving a booking holds two provider/day locks, taken in date order; if the booking changed
day while waiting, it answers 409 rather than take a third out of order. Adding days off
takes the lock of each day, also in date order, so a booking made at the same moment is
either counted or refused.
External refund I/O happens outside database transactions.

Use the tests in [ENGINEERING.md](ENGINEERING.md) to demonstrate these behaviors.
