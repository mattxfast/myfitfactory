#!/usr/bin/env bash
# À exécuter dans Google Cloud Shell avec le compte responsable du pilote.
set -euo pipefail
project=${1:-}
if [[ ! $project =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]]; then
  echo "Indique un identifiant inédit de projet Google Cloud de 6 à 30 caractères." >&2
  exit 2
fi
# Arrêt si le projet existe déjà. Aucun changement de projet par défaut ni de facturation.
gcloud projects create "$project" --name="myFitFactory Health Test"
gcloud services enable health.googleapis.com --project="$project"
gcloud services list --enabled --project="$project" --format='value(config.name)' | grep -Fx health.googleapis.com
printf 'Configuration du consentement et du client Web dans https://console.cloud.google.com/auth/overview?project=%s\n' "$project"
