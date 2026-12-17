# Isolated test oracle only. The target image never contains Python.
FROM python:3.13-slim-bookworm
WORKDIR /opt/baseline
RUN apt-get update && apt-get install -y --no-install-recommends build-essential libpq-dev gettext git && rm -rf /var/lib/apt/lists/*
COPY requirements.txt requirements_testing.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements_testing.txt
COPY --chown=10001:10001 netbox ./netbox
COPY --chown=10001:10001 docs ./docs
COPY --chown=10001:10001 deploy/reference/configuration.py ./netbox/netbox/configuration.py
COPY --chown=10001:10001 --chmod=0555 deploy/reference/entry.sh ./entry.sh
RUN chown 10001:10001 /opt/baseline /opt/baseline/netbox && chmod -R u+rwX /opt/baseline/netbox
USER 10001:10001
ENV HOME=/tmp PYTHONUNBUFFERED=1
CMD ["sh","entry.sh"]
