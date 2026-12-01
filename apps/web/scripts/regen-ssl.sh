#!/usr/bin/env bash
# Regenerate dev SSL certificates and reinstall the CA.
# Linux/Debian-Ubuntu only — install step uses sudo + update-ca-certificates
# (the trust store paths are not portable). Run from any cwd.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SCRIPT_DIR"

SSL_DIR="ssl"
mkdir -p "$SSL_DIR"

echo "🔑 Generating CA..."
openssl genrsa -out "$SSL_DIR/ca-key.pem" 4096 2>/dev/null
openssl req -new -x509 -days 3650 -key "$SSL_DIR/ca-key.pem" \
  -out "$SSL_DIR/ca.pem" -subj "/CN=omp-deck-dev-CA" 2>/dev/null

echo "🔑 Generating server cert..."
openssl genrsa -out "$SSL_DIR/server-key.pem" 2048 2>/dev/null
openssl req -new -key "$SSL_DIR/server-key.pem" \
  -out "$SSL_DIR/server.csr" -subj "/CN=localhost" 2>/dev/null
openssl x509 -req -in "$SSL_DIR/server.csr" \
  -CA "$SSL_DIR/ca.pem" -CAkey "$SSL_DIR/ca-key.pem" \
  -CAcreateserial -out "$SSL_DIR/server.pem" -days 3650 \
  -extfile <(printf "subjectAltName=DNS:localhost,DNS:*.localhost,IP:127.0.0.1,IP:0.0.0.0") 2>/dev/null

echo "🔒 Setting key permissions..."
chmod 600 "$SSL_DIR/ca-key.pem" "$SSL_DIR/server-key.pem"

echo "📦 Installing CA in system trust store..."
sudo cp "$SSL_DIR/ca.pem" /usr/local/share/ca-certificates/omp-deck-dev-ca.crt
sudo update-ca-certificates

echo "✅ Done. Access via https://localhost:5173 or https://192.168.x.x:5173"
