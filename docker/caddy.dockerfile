FROM caddy:2.11.9-alpine

COPY frontend/dist/ /usr/share/caddy/html/
COPY docker/Caddyfile /etc/caddy/Caddyfile
