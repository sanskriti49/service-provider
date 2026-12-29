import { Navigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { signedInDestination } from "../utils/returnTo";

export default function GuestRoute({ children }) {
	const { user, isValid } = useAuth();

	if (!isValid || !user) return children;

	const { to, state } = signedInDestination(user.role);
	return <Navigate to={to} state={state} replace />;
}
