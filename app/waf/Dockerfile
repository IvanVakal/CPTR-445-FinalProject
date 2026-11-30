# Ridgeline WAF sidecar (NET-7): NGINX reverse proxy with ModSecurity v3 and the OWASP Core Rule Set
# in blocking mode (paranoia level 1). Satisfies PCI DSS 6.4.2 (automated protection for public web apps).
# The weekly patch run rebuilds this image with --pull, so the newest CRS and Alpine fixes are picked up (AUT-5).
FROM owasp/modsecurity-crs:nginx-alpine
USER root
RUN apk upgrade --no-cache
USER 101
