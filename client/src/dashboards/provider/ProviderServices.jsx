import { useEffect, useState, useMemo } from "react";
import { AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import api from "../../api/axiosInstance";
import { useAuth } from "../../hooks/useAuth";
import { UNIT_LABELS, getAllowedUnits } from "../../utils/pricingHelper";
import ConfirmDialog from "../../ui/ConfirmDialog";
import ServicePicture from "../../ui/ServicePicture";
import Sheet from "../../ui/Sheet";
import { Button, EmptyState, ErrorState, PageHeader, Pill, Skeleton, Slip } from "../../ui/kit";
import { formatINR, formatTime, unitSuffix } from "../../utils/format";
import { estimateFee, estimateNet, PLATFORM_FEE_LABEL } from "../../utils/platform";

const DAYS_OF_WEEK = [
	{ label: "Sun", value: 0 },
	{ label: "Mon", value: 1 },
	{ label: "Tue", value: 2 },
	{ label: "Wed", value: 3 },
	{ label: "Thu", value: 4 },
	{ label: "Fri", value: 5 },
	{ label: "Sat", value: 6 },
];

const fieldCls = "min-h-12 w-full rounded-xl border border-line-2 bg-sheet font-normal text-ink";

export default function ProviderServices() {
	const { user } = useAuth();
	const [allMarketplaceServices, setAllMarketplaceServices] = useState([]);
	const [myServices, setMyServices] = useState([]);
	const [loading, setLoading] = useState(true);
	const [updatingId, setUpdatingId] = useState(null);
	const [activeTab, setActiveTab] = useState("active");
	const [selectedService, setSelectedService] = useState(null);
	const [customPrice, setCustomPrice] = useState("");
	const [priceUnit, setPriceUnit] = useState("fixed");

	const [selectedDays, setSelectedDays] = useState([1, 2, 3, 4, 5]);
	const [startTime, setStartTime] = useState("09:00");
	const [endTime, setEndTime] = useState("18:00");
	const [hours, setHours] = useState(null); // The saved weekly schedule, or null when there isn't one.
	const [loadError, setLoadError] = useState(false);
	const [reloadKey, setReloadKey] = useState(0);
	const [pendingPauseService, setPendingPauseService] = useState(null);

	useEffect(() => {
		if (!user?.id) {
			setLoading(false);
			return;
		}
		const load = async () => {
			setLoading(true);
			try {
				const [marketRes, myRes, profileRes] = await Promise.allSettled([
					api.get("/api/services/v1"),
					api.get(`/api/providers/v1/${user.id}/services`),
					api.get(`/api/providers/v1/${user.custom_id || user.id}`),
				]);
				// A new provider has no public profile yet (404), so only a failed request is an error.
				const profileMissing = profileRes.status === "rejected" && profileRes.reason?.response?.status === 404;
				setLoadError(marketRes.status === "rejected" || myRes.status === "rejected" || (profileRes.status === "rejected" && !profileMissing));
				if (profileRes.status === "fulfilled") {
					const saved = (profileRes.value.data?.provider || profileRes.value.data)?.availability;
					setHours(Array.isArray(saved) && saved.length ? saved : null);
				}

				if (marketRes.status === "fulfilled") {
					const list = marketRes.value.data;
					setAllMarketplaceServices(
						Array.isArray(list) ? list : (list?.data ?? []),
					);
				}
				if (myRes.status === "fulfilled") {
					setMyServices(myRes.value.data ?? []);
				}
			} catch (err) {
				console.error("Services load error:", err);
				toast.error("Failed to load service list");
			} finally {
				setLoading(false);
			}
		};
		load();
	}, [user?.id, user?.custom_id, reloadKey]);

	const discoverableServices = useMemo(() => {
		const myIds = new Set(myServices.map((s) => s.id));
		return allMarketplaceServices.filter((s) => !myIds.has(s.id));
	}, [myServices, allMarketplaceServices]);

	const currentAllowedUnits = useMemo(() => {
		if (!selectedService) return ["fixed"];
		return getAllowedUnits(selectedService.slug, selectedService.price_unit);
	}, [selectedService]);

	const toggleDaySelection = (dayVal) => {
		setSelectedDays((prev) =>
			prev.includes(dayVal)
				? prev.filter((d) => d !== dayVal)
				: [...prev, dayVal].sort(),
		);
	};

	const handleSavePrice = async (e) => {
		e.preventDefault();
		if (!selectedService) return;

		const finalPrice = parseFloat(customPrice);
		if (isNaN(finalPrice) || finalPrice <= 0) {
			toast.error("Please enter a valid price");
			return;
		}
		if (!hours && (selectedDays.length === 0 || startTime >= endTime)) {
			toast.error("Choose at least one day, and an end time after the start");
			return;
		}
		const isExisting = myServices.some((s) => s.id === selectedService.id);
		const loadingKey = selectedService.slug ?? selectedService.id;
		setUpdatingId(loadingKey);

		try {
			const payload = {
				slug: selectedService.slug,
				price: finalPrice,
				price_unit: priceUnit,
				// The API replaces the whole weekly schedule, for every service, when hours are sent.
				...(!hours && { availability: { days: selectedDays, startTime, endTime } }),
			};
			await api.post(`/api/providers/v1/${user.id}/services`, payload);
			if (isExisting) {
				setMyServices((prev) =>
					prev.map((s) =>
						s.id === selectedService.id
							? { ...s, price: finalPrice, price_unit: priceUnit }
							: s,
					),
				);
				toast.success("Price updated");
			} else {
				setMyServices((prev) => [
					...prev,
					{
						...selectedService,
						price: finalPrice,
						price_unit: priceUnit,
						is_visible: true,
					},
				]);
				toast.success(`${selectedService.name} is live`);
				setActiveTab("active");
			}

			setSelectedService(null);
		} catch (err) {
			const msg =
				err.response?.data?.error || "Failed to save service settings";
			toast.error(msg);
		} finally {
			setUpdatingId(null);
		}
	};

	const handleToggleVisibility = async (serviceItem) => {
		const nextVis = !serviceItem.is_visible;
		setUpdatingId(serviceItem.id);
		try {
			await api.put(
				`/api/providers/v1/${user.id}/services/${serviceItem.id}/visibility`,
				{ is_visible: nextVis },
			);
			setMyServices((prev) =>
				prev.map((s) =>
					s.id === serviceItem.id ? { ...s, is_visible: nextVis } : s,
				),
			);
			toast.success(
				nextVis
					? `${serviceItem.name} is live`
					: `${serviceItem.name} is paused`,
			);
		} catch {
			toast.error("That didn't save. Please try again.");
		} finally {
			setUpdatingId(null);
		}
	};

	const handleToggleClick = (serviceItem) => {
		if (serviceItem.is_visible) {
			setPendingPauseService(serviceItem);
		} else {
			handleToggleVisibility(serviceItem);
		}
	};

	const openEditDrawer = (service) => {
		setSelectedService(service);
		setCustomPrice(service.price ? String(Number(service.price)) : "");

		const allowed = getAllowedUnits(service.slug, service.price_unit);
		const existingUnit = service.price_unit?.toLowerCase().trim();

		if (existingUnit && allowed.includes(existingUnit)) {
			setPriceUnit(existingUnit);
		} else {
			setPriceUnit(allowed[0] || "fixed");
		}
	};

	if (loading) {
		return (
			<div role="status" aria-label="Loading your services" className="space-y-5"><Skeleton className="h-16 w-80" /><Skeleton className="h-56" /></div>
		);
	}

	const editing = selectedService && myServices.some((s) => s.id === selectedService.id);
	const saving = selectedService && updatingId === (selectedService.slug ?? selectedService.id);
	const list = activeTab === "active" ? myServices : discoverableServices;

	return (
		<div className="space-y-7">
			<PageHeader title="Services and prices">Customers can only find you for the services you list here.</PageHeader>

			<div role="tablist" aria-label="Services" className="inline-flex rounded-full well p-1">
				{[["active", "Yours", myServices.length], ["explore", "Add more", discoverableServices.length]].map(([key, label, count]) => (
					<button key={key} type="button" role="tab" aria-selected={activeTab === key} onClick={() => setActiveTab(key)}
						className={`min-h-10 rounded-full px-5 text-[15px] font-semibold transition-colors ${activeTab === key ? "jelly bg-genie text-white" : "border border-transparent text-ink-2 hover:text-ink"}`}>{label} ({count})</button>
				))}
			</div>

			{loadError ? <ErrorState title="Your services didn't load" onRetry={() => setReloadKey((key) => key + 1)} /> : list.length === 0 ? (
				activeTab === "active"
					? <EmptyState scene="workbench" title="No services listed yet" action={<Button onClick={() => setActiveTab("explore")}>Choose a service</Button>}>Customers can't find or book you until you list at least one.</EmptyState>
					: <EmptyState scene="workbench" title="You offer everything on TaskGenie">There are no more services to add right now.</EmptyState>
			) : (
				<ul className="divide-y divide-line rounded-3xl glass">
					{list.map((service) => {
						const mine = activeTab === "active";
						return (
							<li key={service.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:px-5">
								<ServicePicture service={service} className={`h-14 w-18 shrink-0 rounded-xl ${service.is_visible === false ? "grayscale" : ""}`} />
								<div className="min-w-0 flex-1 basis-44">
									<p className="flex flex-wrap items-center gap-2 font-bold text-ink">{service.name}{mine && <Pill tone={service.is_visible ? "leaf" : "muted"}>{service.is_visible ? "Live" : "Paused"}</Pill>}</p>
									{mine ? <p className="text-[15px] text-ink-2"><span className="font-bold text-ink">{formatINR(service.price)}</span> {unitSuffix(service.price_unit)}</p>
										: <p className="line-clamp-1 text-[15px] text-ink-2">{service.description}</p>}
								</div>
								<div className="flex gap-2 max-sm:w-full">
									{mine && <Button variant="quiet" size="sm" loading={updatingId === service.id} onClick={() => handleToggleClick(service)}>{service.is_visible ? "Pause" : "Go live"}</Button>}
									<Button variant="secondary" size="sm" className="max-sm:flex-1" icon={mine ? undefined : Plus} aria-label={mine ? `Edit ${service.name}` : `Add ${service.name}`} onClick={() => openEditDrawer(service)}>{mine ? "Edit price" : "Add"}</Button>
								</div>
							</li>
						);
					})}
				</ul>
			)}

			<AnimatePresence>
				{selectedService && (
					<Sheet id="service-setup" title={selectedService.name} subtitle={editing ? "Change your price" : "Set your price to start"} onClose={() => setSelectedService(null)}
						footer={<Button type="submit" form="service-form" className="w-full" loading={saving}>{editing ? "Save changes" : "List this service"}</Button>}>
						<form id="service-form" onSubmit={handleSavePrice} className="space-y-6">
							<div className="grid grid-cols-2 gap-3">
								<label className="font-semibold text-ink">Your price
									<span className="relative mt-1.5 block"><span aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-ink-2">₹</span>
										<input type="number" inputMode="decimal" required min="1" step="any" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} className={`${fieldCls} pl-8 font-bold`} /></span>
								</label>
								<label className="font-semibold text-ink">Charged
									<select value={priceUnit} onChange={(e) => setPriceUnit(e.target.value)} className={`${fieldCls} mt-1.5 px-3`}>
										{currentAllowedUnits.map((unit) => <option key={unit} value={unit}>{UNIT_LABELS[unit] || unit}</option>)}
									</select>
								</label>
							</div>
							<Slip topClassName="p-4" stubClassName="p-4" stub={<p className="flex items-baseline justify-between font-bold text-ink">You keep about<span className="text-2xl text-leaf">{formatINR(estimateNet(customPrice))}</span></p>}>
								<p className="flex justify-between text-[15px] text-ink-2">Platform fee, est. {PLATFORM_FEE_LABEL}<span className="font-semibold text-ink">−{formatINR(estimateFee(customPrice))}</span></p>
							</Slip>
							{hours ? (
								<div className="rounded-xl border border-line bg-sheet p-4">
									<p className="font-semibold text-ink">Your hours, for all services</p>
									<ul className="mt-2 space-y-1 text-[15px] text-ink-2">
										{DAYS_OF_WEEK.map((day) => ({ day, rules: hours.filter((rule) => Number(rule.day ?? rule.day_of_week) === day.value) })).filter(({ rules }) => rules.length).map(({ day, rules }) => (
											<li key={day.value} className="flex justify-between"><span>{day.label}</span><span>{rules.map((rule) => `${formatTime(rule.start || rule.start_time)} to ${formatTime(rule.end || rule.end_time)}`).join(", ")}</span></li>
										))}
									</ul>
									<Button to="/provider/dashboard/settings#availability" variant="quiet" size="sm" className="-ml-3.5 mt-1">Change hours</Button>
								</div>
							) : <>
							<fieldset>
								<legend className="font-semibold text-ink">Days you work</legend>
								<div className="mt-2 grid grid-cols-7 gap-1.5">
									{DAYS_OF_WEEK.map((day) => (
										<button key={day.value} type="button" aria-pressed={selectedDays.includes(day.value)} onClick={() => toggleDaySelection(day.value)}
											className={`min-h-11 rounded-lg border text-sm font-semibold ${selectedDays.includes(day.value) ? "jelly bg-genie text-white" : "puff text-ink-2 hover:border-genie"}`}>{day.label}</button>
									))}
								</div>
							</fieldset>
							<div className="grid grid-cols-2 gap-3">
								<label className="font-semibold text-ink">From<input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} className={`${fieldCls} mt-1.5 px-3`} /></label>
								<label className="font-semibold text-ink">Until<input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} className={`${fieldCls} mt-1.5 px-3`} /></label>
							</div>
							</>}
						</form>
					</Sheet>
				)}
			</AnimatePresence>

			<ConfirmDialog
				isOpen={!!pendingPauseService}
				onClose={() => setPendingPauseService(null)}
				onConfirm={async () => {
					const target = pendingPauseService;
					setPendingPauseService(null);
					await handleToggleVisibility(target);
				}}
				title={`Pause ${pendingPauseService?.name || "this service"}?`}
				description="New customers won't see you for this service until you go live again."
				confirmText="Pause service"
				cancelText="Keep it live"
				variant="warning"
			/>
		</div>
	);
}
