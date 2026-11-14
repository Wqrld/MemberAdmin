# Backup / restore tooling image: pg_dump 17 (matches the server), age, rclone.
# Build: docker build -t memberadmin-backup ops/backup
FROM postgres:17-alpine
RUN apk add --no-cache bash age rclone tar coreutils curl tini docker-cli
COPY lib.sh backup.sh restore.sh restore-drill.sh scheduler.sh /opt/backup/
RUN chmod 0755 /opt/backup/*.sh
ENV PATH="/opt/backup:${PATH}"
USER postgres
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["/opt/backup/scheduler.sh"]
