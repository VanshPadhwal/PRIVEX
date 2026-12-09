#!/usr/bin/env sh
# Generates a throw-away CA and a server certificate for the TLS sample target used by the
# connector tests (docker compose --profile connectors: target-pg-tls). Local test material only:
# written to deploy/tls-test/ (git-ignored), never used for anything else.
#   sh deploy/make-test-tls.sh
set -eu
cd "$(dirname "$0")"
out=tls-test
mkdir -p "$out"
cd "$out"
[ -f server.crt ] && { echo "deploy/tls-test already exists"; exit 0; }
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout ca.key -out ca.crt -subj "/CN=PRIVEX test CA"
MSYS_NO_PATHCONV=1 openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=pg-tls.privex.test"
printf "subjectAltName=DNS:pg-tls.privex.test\n" > san.ext
MSYS_NO_PATHCONV=1 openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 365 -out server.crt -extfile san.ext
rm -f server.csr san.ext ca.srl
echo "deploy/tls-test: ca.crt server.crt server.key (CN/SAN pg-tls.privex.test)"
