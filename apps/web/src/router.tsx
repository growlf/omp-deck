import { useEffect, useRef } from "react";
import { createBrowserRouter, Outlet, RouterProvider, useLocation, useNavigate } from "react-router-dom";
import { ChatView } from "./views/ChatView";
import { TasksView } from "./views/TasksView";
import { RoutinesView } from "./views/RoutinesView";
import { RunDetailView } from "./views/RunDetailView";
import { InboxView } from "./views/InboxView";
import { MarketplaceView } from "./views/MarketplaceView";
import { KbView } from "./views/KbView";
import { MemoryView } from "./views/MemoryView";
import { RoadmapView } from "./views/RoadmapView";
import { CapabilitiesView } from "./views/CapabilitiesView";
import { Navigate } from "react-router-dom";
import { SettingsView } from "./views/SettingsView";
import { IntegrationsView } from "./views/IntegrationsView";
import { OnboardingView } from "./views/OnboardingView";
import { ConfigCheckView } from "./views/ConfigCheckView";
import { onboardingApi } from "@/lib/onboarding-api";

/**
 * First-paint redirect: if the server reports `needsOnboarding`, route
 * brand-new users to the wizard instead of an empty chat. When the deck
 * is already configured out-of-band (`configExists` — KB exists, a
 * provider credential, or a start.md) but the onboarding flag was never
 * written, route to the advisory config-check screen instead of the full
 * wizard. Fires once per page load on any URL — the wizard is not a
 * destination for an already-configured deck.
 */
function OnboardingGate() {
	const navigate = useNavigate();
	const location = useLocation();
	const checked = useRef(false);
	useEffect(() => {
		if (checked.current) return;
		checked.current = true;
		void onboardingApi
			.state()
			.then((state) => {
				if (!state.needsOnboarding) return;
				const target = state.configExists ? "/config-check" : "/onboarding";
				if (location.pathname !== target) {
					navigate(target, { replace: true });
				}
			})
			.catch(() => {
				// State endpoint failed — don't block the app. Onboarding can be
				// re-run from Settings if the gate misfires.
			});
	}, [location.pathname, navigate]);
	return <Outlet />;
}

const router = createBrowserRouter([
	{
		element: <OnboardingGate />,
		children: [
			{ path: "/", element: <ChatView /> },
			{ path: "/tasks", element: <TasksView /> },
			{ path: "/routines", element: <RoutinesView /> },
			{ path: "/routines/:id/runs/:runId", element: <RunDetailView /> },
			{ path: "/inbox", element: <InboxView /> },
			{ path: "/marketplace", element: <MarketplaceView /> },
			{ path: "/capabilities", element: <CapabilitiesView /> },
			{ path: "/skills", element: <Navigate to="/capabilities" replace /> },
			{ path: "/kb", element: <KbView /> },
			{ path: "/memory", element: <MemoryView /> },
			{ path: "/roadmap", element: <RoadmapView /> },
			{ path: "/integrations", element: <IntegrationsView /> },
			{ path: "/settings", element: <SettingsView /> },
			{ path: "/onboarding", element: <OnboardingView /> },
			{ path: "/config-check", element: <ConfigCheckView /> },
		],
	},
]);

export function AppRouter() {
	return <RouterProvider router={router} />;
}
