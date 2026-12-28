# PocketBase + Quip static UI. No Railway deploy in this build.
FROM debian:bookworm-slim

ARG PB_VERSION=0.40.6
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL -o /tmp/pb.zip "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip" \
  && unzip /tmp/pb.zip -d /app \
  && rm /tmp/pb.zip \
  && apt-get purge -y curl unzip \
  && apt-get autoremove -y

WORKDIR /app
COPY pb_hooks /app/pb_hooks
COPY pb_migrations /app/pb_migrations
COPY pb_public /app/pb_public

EXPOSE 8090
VOLUME ["/pb_data"]
CMD ["./pocketbase", "serve", "--http=0.0.0.0:8090", "--dir=/pb_data", "--hooksDir=/app/pb_hooks", "--migrationsDir=/app/pb_migrations", "--publicDir=/app/pb_public"]
