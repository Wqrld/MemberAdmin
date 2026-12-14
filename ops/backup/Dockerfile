# Backup / restore tooling image: pg_dump 17 (matches the server), age, rclone.
# Build: docker build -t memberadmin-backup ops/backup
#
# Plain Alpine with the PostgreSQL client only: the scripts never run a server, so the
# postgres image's server binaries and gosu (a Go binary that lags behind Go security
# fixes) are left out. The client package creates the `postgres` user with uid/gid 70 and
# home /var/lib/postgresql, as in that image, so existing volume ownership still fits.
FROM alpine:3.25
RUN apk add --no-cache postgresql17-client bash age rclone tar coreutils curl tini docker-cli \
    && test "$(id -u postgres):$(id -g postgres)" = "70:70"
COPY lib.sh backup.sh restore.sh restore-drill.sh scheduler.sh /opt/backup/
RUN chmod 0755 /opt/backup/*.sh
ENV PATH="/opt/backup:${PATH}"
USER postgres
WORKDIR /var/lib/postgresql
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["/opt/backup/scheduler.sh"]
