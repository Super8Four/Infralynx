# Configuration for the isolated upstream Django test oracle only.
import os
from netbox.configuration_testing import *
ALLOWED_HOSTS = ['localhost','127.0.0.1','reference','reference.infralynx-test.svc.cluster.local','testserver']
DATABASES = {'default': {'NAME':'netbox', 'USER':'netbox', 'PASSWORD':os.environ['PGPASSWORD'], 'HOST':'reference-db', 'PORT':5432}}
REDIS = {role: {'HOST':'reference-cache','PASSWORD':os.environ['CACHE_PASSWORD'],'DATABASE':idx + (4 if os.getenv("RUN_SUITE") == "yes" else 0)} for idx, role in enumerate(('tasks','caching'))}
SECRET_KEY = os.environ['SECRET_KEY']
API_TOKEN_PEPPERS = {1:os.environ['SECRET_KEY']}
if os.getenv("RUN_SUITE") != "yes":
    PLUGINS = []
