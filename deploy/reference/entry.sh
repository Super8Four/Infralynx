#!/bin/sh
set -eu
python netbox/manage.py collectstatic --no-input -v 0
if [ "${RUN_SUITE:-}" = yes ]; then
  exec python netbox/manage.py test netbox/ --no-input --timing --parallel 2 --verbosity 1
fi
python netbox/manage.py migrate --no-input -v 0
python netbox/manage.py shell -c '
import os
from users.models import User, Token
u, _ = User.objects.get_or_create(username="admin", defaults={"is_superuser":True})
u.set_password(os.environ["ADMIN_PASSWORD"])
u.save()
if not Token.objects.filter(user=u,version=1,plaintext=os.environ["BASE_TOKEN"]).exists():
    Token.objects.create(user=u,version=1,token=os.environ["BASE_TOKEN"])
'
exec python netbox/manage.py runserver 0.0.0.0:8000 --noreload --insecure
