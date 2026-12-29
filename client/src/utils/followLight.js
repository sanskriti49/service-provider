/** Moves the highlight of a `lit` pane to the pointer. Writes styles directly so nothing re-renders. */
export function followLight(event) {
	if (event.pointerType !== "mouse") return;
	const box = event.currentTarget.getBoundingClientRect();
	event.currentTarget.style.setProperty("--light-x", `${event.clientX - box.left}px`);
	event.currentTarget.style.setProperty("--light-y", `${event.clientY - box.top}px`);
}
