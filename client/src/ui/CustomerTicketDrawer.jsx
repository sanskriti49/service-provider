import { useState, useEffect, useCallback, useRef } from "react";
import { ArrowLeft, ChevronRight, Send } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import api from "../api/axiosInstance";
import { useAuth } from "../contexts/AuthContext";
import Sheet from "./Sheet";
import { Button, EmptyState, ErrorState, Pill, Skeleton } from "./kit";

const STATUS = {
	open: ["Open", "sea"],
	in_progress: ["Being looked at", "lamp"],
	resolved: ["Resolved", "leaf"],
	closed: ["Closed", "muted"],
};
const when = (date) => new Date(date).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function StatusTag({ status }) {
	const [label, tone] = STATUS[status] || STATUS.open;
	return <Pill tone={tone}>{label}</Pill>;
}

const Message = ({ name, date, children, staff = false }) => (
	<li className={`rounded-3xl p-4 ${staff ? "mr-6 bg-genie-tint" : "ml-6 bg-white shadow-soft ring-1 ring-genie/10"}`}>
		<p className="flex justify-between gap-3 text-sm text-ink-2"><span className="font-semibold text-ink">{name}</span><span>{when(date)}</span></p>
		<p className="mt-1 whitespace-pre-wrap text-ink">{children}</p>
	</li>
);

export default function CustomerTicketDrawer({
	isOpen,
	onClose,
	initialTicketNumber = null,
	initialToken = null,
}) {
	const { user } = useAuth();
	const [activeView, setActiveView] = useState("list"); // "list" | "thread" | "lookup"

	// Tickets list state (for authenticated users)
	const [myTickets, setMyTickets] = useState([]);
	const [loadingList, setLoadingList] = useState(false);
	const [listFailed, setListFailed] = useState(false);

	// Thread view state
	const [currentTicketNumber, setCurrentTicketNumber] = useState(initialTicketNumber);
	const [currentToken, setCurrentToken] = useState(initialToken);
	const [ticketDetail, setTicketDetail] = useState(null);
	const [replies, setReplies] = useState([]);
	const [loadingThread, setLoadingThread] = useState(false);
	const [replyText, setReplyText] = useState("");
	const [sendingReply, setSendingReply] = useState(false);
	const replyInFlight = useRef(false);
	const pendingReply = useRef(null);
	const threadRevision = useRef(0);

	// Guest Lookup Form state
	const [lookupNumber, setLookupNumber] = useState("");
	const [lookupToken, setLookupToken] = useState("");
	const [lookupError, setLookupError] = useState("");

	// 1. Fetch user's tickets if authenticated
	const fetchMyTickets = useCallback(async () => {
		if (!user) return;
		setLoadingList(true);
		setListFailed(false);
		try {
			const res = await api.get("/api/support/my-tickets");
			if (res.data?.success) {
				setMyTickets(res.data.tickets || []);
			}
		} catch {
			setListFailed(true);
		} finally {
			setLoadingList(false);
		}
	}, [user]);

	// 2. Fetch specific ticket thread
	const loadTicketThread = useCallback(
		async (ticketNum, token = null) => {
			if (!ticketNum) return;
			const revision = ++threadRevision.current;
			if (!token) { try { token = sessionStorage.getItem(`support-ticket:${ticketNum}`); } catch { /* Manual token entry remains available. */ } }
			setLoadingThread(true);
			setTicketDetail(null);
			setReplies([]);
			setCurrentToken(null);
			setReplyText("");
			try {
				const config = {};
				if (token) {
					config.headers = { "x-ticket-token": token };
				}
				const res = await api.get(`/api/support/tickets/${ticketNum}`, config);
				if (revision !== threadRevision.current) return;
				if (res.data?.success) {
					setTicketDetail(res.data.ticket);
					setReplies(res.data.replies || []);
					setCurrentTicketNumber(ticketNum);
					setCurrentToken(token || null);
					setActiveView("thread");
				}
			} catch (err) {
				if (revision !== threadRevision.current) return;
				setLookupError(err.response?.data?.error || "We couldn't open that ticket. Check the number and code.");
				setActiveView(user ? "list" : "lookup");
				if (user) { toast.error("That ticket didn't open. Please try again."); fetchMyTickets(); }
			} finally {
				if (revision === threadRevision.current) setLoadingThread(false);
			}
		},
		[user, fetchMyTickets]
	);

	// Initial load behavior
	useEffect(() => {
		const revisions = threadRevision;
		if (isOpen) {
			if (initialTicketNumber) {
				loadTicketThread(initialTicketNumber, initialToken);
			} else if (user) {
				setActiveView("list");
				fetchMyTickets();
			} else {
				setActiveView("lookup");
			}
		}
		return () => { revisions.current++; };
	}, [isOpen, initialTicketNumber, initialToken, user, fetchMyTickets, loadTicketThread]);

	// Listen for global custom events to open specific ticket
	useEffect(() => {
		const handleOpenTicketEvent = (e) => {
			if (e.detail?.ticketNumber) {
				loadTicketThread(e.detail.ticketNumber, e.detail.token || null);
			}
		};
		window.addEventListener("open:support-ticket", handleOpenTicketEvent);
		return () => {
			window.removeEventListener("open:support-ticket", handleOpenTicketEvent);
		};
	}, [loadTicketThread]);

	// Submit customer reply
	const handleSendReply = async (e) => {
		e.preventDefault();
		if (!replyText.trim() || replyInFlight.current || !currentTicketNumber) return;
		replyInFlight.current = true;
		setSendingReply(true);
		try {
			const payload = { message: replyText.trim() };
			const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([currentTicketNumber, payload.message])));
			const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
			const storageKey = `support-ticket:reply:${currentTicketNumber}`;
			if (!pendingReply.current) { try { pendingReply.current = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { /* Keep retry state in memory. */ } }
			if (!pendingReply.current || pendingReply.current.fingerprint !== fingerprint) pendingReply.current = { fingerprint, id: crypto.randomUUID() };
			try { sessionStorage.setItem(storageKey, JSON.stringify(pendingReply.current)); } catch { /* Keep retry state in memory. */ }
			const config = { headers: { 'Idempotency-Key': pendingReply.current.id } };
			if (currentToken) {
				config.headers["x-ticket-token"] = currentToken;
			}
			const res = await api.post(
				`/api/support/tickets/${currentTicketNumber}/reply`,
				payload,
				config
			);
			if (res.data?.success) {
				pendingReply.current = null;
				try { sessionStorage.removeItem(storageKey); } catch { /* Nothing stored to clear. */ }
				toast.success("Reply sent");
				setReplyText("");
				loadTicketThread(currentTicketNumber, currentToken);
			}
		} catch (err) {
			toast.error(err.response?.data?.error || "That didn't send. Please try again.");
		} finally {
			replyInFlight.current = false;
			setSendingReply(false);
		}
	};

	// Guest ticket lookup
	const handleLookupSubmit = (e) => {
		e.preventDefault();
		setLookupError("");
		if (!lookupNumber.trim()) {
			setLookupError("Enter your ticket number.");
			return;
		}
		loadTicketThread(lookupNumber.trim(), lookupToken.trim() || null);
	};

	const inThread = activeView === "thread" && ticketDetail;
	const back = () => { setActiveView("list"); setTicketDetail(null); fetchMyTickets(); };

	return (
		<AnimatePresence>
			{isOpen && (
				<Sheet id="support-tickets" onClose={onClose} title={inThread ? ticketDetail.subject : activeView === "lookup" ? "Find your ticket" : "My tickets"}
					subtitle={inThread ? <span className="flex flex-wrap items-center gap-2">#{ticketDetail.ticket_number}<StatusTag status={ticketDetail.status} /></span> : undefined}
					footer={inThread && !loadingThread && (
						<form onSubmit={handleSendReply} className="flex items-end gap-2">
							<textarea rows={2} aria-label="Your reply" placeholder="Type your response to support staff..." value={replyText} onChange={(event) => setReplyText(event.target.value)}
								className="min-w-0 flex-1 resize-none rounded-2xl border border-line-2 bg-sheet p-3 text-ink" />
							<Button type="submit" icon={Send} aria-label="Send Reply" loading={sendingReply} disabled={!replyText.trim()}><span className="max-sm:sr-only">Send</span></Button>
						</form>
					)}>
					{loadingThread && <div role="status" aria-label="Opening ticket" className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-20" /></div>}

					{!loadingThread && inThread && (
						<>
							{user && <button type="button" onClick={back} className="-mt-2 inline-flex min-h-11 items-center gap-1.5 font-semibold text-genie"><ArrowLeft size={17} aria-hidden="true" />All tickets</button>}
							<ul className="space-y-3">
								<Message name="You" date={ticketDetail.created_at}>{ticketDetail.message}</Message>
								{replies.map((reply) => <Message key={reply.id} staff={reply.sender_role === "admin"} name={reply.sender_role === "admin" ? `${reply.sender_name}, TaskGenie` : reply.sender_name} date={reply.created_at}>{reply.message}</Message>)}
							</ul>
							{!replies.some((reply) => reply.sender_role === "admin") && <p className="text-ink-2">No answer yet. It will show up here.</p>}
						</>
					)}

					{!loadingThread && activeView === "list" && (
						loadingList ? <div role="status" aria-label="Loading tickets" className="space-y-3"><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
							: listFailed ? <ErrorState title="Your tickets didn't load" onRetry={fetchMyTickets} />
								: myTickets.length === 0 ? <EmptyState scene="support" title="No tickets yet">When you ask us something, the conversation stays here.</EmptyState>
									: (
										<ul className="space-y-2.5">
											{myTickets.map((ticket) => (
												<li key={ticket.id}>
													<button type="button" onClick={() => loadTicketThread(ticket.ticket_number)} className="flex w-full items-center gap-3 rounded-3xl bg-white p-4 text-left shadow-soft ring-1 ring-genie/10 hover:bg-genie-tint">
														<span className="min-w-0 flex-1">
															<span className="block truncate font-semibold text-ink">{ticket.subject}</span>
															<span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-2"><StatusTag status={ticket.status} />{when(ticket.created_at)}{Number(ticket.reply_count) > 0 && `, ${ticket.reply_count} ${Number(ticket.reply_count) === 1 ? "reply" : "replies"}`}</span>
														</span>
														<ChevronRight size={18} className="shrink-0 text-ink-2" aria-hidden="true" />
													</button>
												</li>
											))}
										</ul>
									)
					)}

					{!loadingThread && activeView === "lookup" && (
						<form onSubmit={handleLookupSubmit} className="space-y-4">
							<p className="text-ink-2">Asked us something without signing in? Use the number and code we gave you.</p>
							<label className="block font-semibold text-ink">Ticket number
								<input value={lookupNumber} onChange={(event) => setLookupNumber(event.target.value)} placeholder="TKT-98F1B2" className="mt-1.5 min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 font-normal" />
							</label>
							<label className="block font-semibold text-ink">Ticket code
								<input value={lookupToken} onChange={(event) => setLookupToken(event.target.value)} autoComplete="off" className="mt-1.5 min-h-12 w-full rounded-xl border border-line-2 bg-sheet px-3.5 font-normal" />
							</label>
							{lookupError && <p role="alert" className="font-medium text-rust">{lookupError}</p>}
							<Button type="submit" size="lg" className="w-full">Open ticket</Button>
						</form>
					)}
				</Sheet>
			)}
		</AnimatePresence>
	);
}
