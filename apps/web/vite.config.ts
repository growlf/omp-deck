import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";

function readManagedEnvPort(): string | undefined {
	try {
		const xdg = process.env.XDG_CONFIG_HOME;
		const configDir = xdg ? path.resolve(xdg) : path.join(os.homedir(), '.config');
		const envPath = path.join(configDir, 'omp-deck', '.env');
		const content = fs.readFileSync(envPath, 'utf8');
		const match = content.match(/^OMP_DECK_PORT=(.+)$/m);
		return match ? match[1]!.trim() : undefined;
	} catch {
		return undefined;
	}
}

// OMP_DECK_DEV=1 forces plain-HTTP serving: the dev stack drops the self-signed
// certs. The web page then opens a ws:// connection directly to the server port
// (see src/lib/ws.ts) — the Vite proxy is NOT used for WS. Prod serves HTTPS.
const DEV = process.env.OMP_DECK_DEV === "1";

const SERVER_PORT = process.env.OMP_DECK_PORT ?? readManagedEnvPort() ?? "8788";
// Listen address — the container publishes the port through this host. The
// proxy targets use loopback inside the container (0.0.0.0 is a publish
// address, not a connectable host).
const SERVER_HOST = process.env.OMP_DECK_HOST ?? "0.0.0.0";
const SERVER_PROXY_HOST = process.env.OMP_DECK_HOST?.trim() === "0.0.0.0" ? "127.0.0.1" : (process.env.OMP_DECK_HOST ?? "127.0.0.1");
const WEB_PORT = Number(process.env.OMP_DECK_WEB_PORT ?? "5173");

// The web half is served by Vite, so the server's /api responses must come
// back through the same address the page lives on. In prod the page is HTTPS
// (server cert); in dev the page is HTTP (OMP_DECK_DEV=1).
const SERVER_URL = DEV
	? `http://${SERVER_PROXY_HOST}:${SERVER_PORT}`
	: `https://${SERVER_PROXY_HOST}:${SERVER_PORT}`;

// ─── HTTPS / SSL Configuration ────────────────────────────────────────────────
// File System Access API requires a secure context (HTTPS or localhost).
// In prod the server serves TLS (self-signed CA, installed on the operator
// machine); in dev the certs are deliberately not loaded (OMP_DECK_DEV=1).
// Generate a self-signed CA + cert:
//   openssl genrsa -out ssl/ca-key.pem 4096
//   openssl req -new -x509 -days 3650 -key ssl/ca-key.pem -out ssl/ca.pem -subj "/CN=omp-deck-ca"
//   openssl genrsa -out ssl/server-key.pem 2048
//   openssl req -new -key ssl/server-key.pem -out ssl/server.csr -subj "/CN=localhost"
//   openssl x509 -req -in ssl/server.csr -CA ssl/ca.pem -CAkey ssl/ca-key.pem \
//     -CAcreateserial -out ssl/server.pem -days 3650 \
//     -extfile <(printf "subjectAltName=DNS:localhost,DNS:*.localhost,IP:127.0.0.1,IP:0.0.0.0")
// Install the CA:  sudo cp ssl/ca.pem /usr/local/share/ca-certificates/omp-deck-ca.crt && sudo update-ca-certificates
// ───────────────────────────────────────────────────────────────────────────────

const sslDir = path.resolve(__dirname, "ssl");
let serverHttps: unknown = false;
if (!DEV) {
	try {
		const caPath = path.join(sslDir, "ca.pem");
		const certPath = path.join(sslDir, "server.pem");
		const keyPath = path.join(sslDir, "server-key.pem");
		if (fs.existsSync(caPath) && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
			serverHttps = {
				ca: fs.readFileSync(caPath),
				key: fs.readFileSync(keyPath),
				cert: fs.readFileSync(certPath),
			};
		}
	} catch {
		// No SSL certs — fall back to HTTP (localhost only)
	}
}

const HTTPS_ENABLED = serverHttps !== false;
const DEV_URL = HTTPS_ENABLED
	? `https://${SERVER_HOST}:${WEB_PORT}`
	: `http://${SERVER_HOST}:${WEB_PORT}`;

export default defineConfig({
	plugins: [react()],
	envPrefix: ["VITE_", "OMP_DECK_"],
	define: {
		__DEV_URL__: JSON.stringify(DEV_URL),
		// The server port is baked into the client so the WS connection can be
		// built in src/lib/ws.ts — the page is served on the web port, the API
		// lives on the server port, and the browser needs the latter.
		__SERVER_PORT__: JSON.stringify(SERVER_PORT),
	},
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "./src"),
		},
	},
	server: {
		host: SERVER_HOST,
		port: WEB_PORT,
		https: serverHttps as any,
		proxy: {
			"/api": {
				target: SERVER_URL,
				changeOrigin: true,
				// Prod serves a self-signed cert (CA installed on the operator
				// machine) — the proxy can't verify it, so skip the check.
				secure: false,
			},
			// The login form (GET/POST /login) and static upload files rendered
			// by pasted markdown are served by the backend, not the SPA — without
			// these proxies the dev cockpit serves the SPA fallback for both.
			"/login": {
				target: SERVER_URL,
				changeOrigin: true,
				secure: false,
			},
			"/uploads": {
				target: SERVER_URL,
				changeOrigin: true,
				secure: false,
			},
		},
	},
	build: {
		// Hermetic e2e builds into e2e/.tmp/dist (see e2e/config.mjs) — note the
		// baked __SERVER_PORT__ below also follows OMP_DECK_PORT at build time.
		outDir: process.env.OMP_DECK_BUILD_OUT_DIR?.trim() || "dist",
		sourcemap: true,
	},
});
