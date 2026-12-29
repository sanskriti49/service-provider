import { useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { forgetReturn, rememberReturn } from "../utils/returnTo";

export default function ProtectedRoute({ children, allowed }) {
	const { user, isValid } = useAuth();
	const location = useLocation();
	const signedOut = !isValid || !user;
	const permitted = !signedOut && user.role && (!allowed || allowed.includes(user.role));

	useEffect(() => {
		if (permitted) forgetReturn();
	}, [permitted]);

	if (signedOut) return <SignInFirst location={location} />;

	if (!user.role) return <Navigate to="/choose-role" replace />;

	if (!permitted) return <Navigate to="/unauthorized" replace />;

	return children;
}

function SignInFirst({ location }) {
	// Saved during render so it exists before the sign-in page reads it.
	rememberReturn(location);
	return <Navigate to="/login" replace />;
}
