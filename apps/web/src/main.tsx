import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Backend gate parity: prod serves the SPA from the backend, so an
// unauthenticated page load 303s to /login. The dev cockpit serves the SPA
// from Vite behind the same backend gate — the backend still enforces the
// check, but the SPA never renders meaningful content without a session,
// so any 401 response redirects to /login instead of surfacing as an
// error in a broken-looking page.
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
	const res = await originalFetch(input, init);
	if (res.status === 401 && !window.location.pathname.startsWith("/login")) {
		window.location.assign("/login");
	}
	return res;
};

ReactDOM.createRoot(document.getElementById("root")!).render(
	<React.StrictMode>
		<App />
	</React.StrictMode>,
);
