#!/usr/bin/env bash
# Builds an image on DigitalOcean and saves it as a snapshot (DR-0057, decisions 2 and 3): a project image
# (the base snapshot plus the project's layer), or the base image itself. Run it from
# an operator's shell that has a working `doctl`.
#
#   images/build-digitalocean.sh <name> <base-snapshot-id> <layer-script> [region] [size]
#
# The base image: images/build-digitalocean.sh base-<yyyymmdd> ubuntu-24-04-x64 images/base/setup.sh
#
#   name          the new snapshot's name, {project}-{yyyymmdd}, for example mapco-20261220
#   base-snapshot the id of the base snapshot to build on (see `doctl compute snapshot list`)
#   layer-script  the project's .seedpod/image.sh, a local file; it runs as root on the build VM
#   region        default ams3; the snapshot exists only in this region
#   size          default s-2vcpu-2gb; the snapshot's minimum disk is this size's disk
#
# It makes a one-off SSH key and a droplet, runs the layer and seal.sh, powers off, saves the
# snapshot, then deletes the droplet and the key. On a failure it deletes them too, unless
# KEEP_ON_FAILURE=1 is set, so that the VM can be inspected.
#
# DR-0057 decision 1 plans Packer for this, with a tart builder too. Until that exists, this script
# is the DigitalOcean builder.
set -euo pipefail

if [ $# -lt 3 ]; then
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
fi
NAME=$1 BASE=$2 LAYER=$3 REGION=${4:-ams3} SIZE=${5:-s-2vcpu-2gb}
HERE="$(cd "$(dirname "$0")" && pwd)"
SEAL="$HERE/base/seal.sh"

case "$NAME" in
  *[!a-z0-9-]* | "" ) echo "name must be lower-case letters, digits and hyphens: $NAME" >&2; exit 2 ;;
esac
[ -f "$LAYER" ] || { echo "no layer script at $LAYER" >&2; exit 2; }
[ -f "$SEAL" ] || { echo "no seal.sh at $SEAL" >&2; exit 2; }
if doctl compute snapshot list --resource droplet --format Name --no-header | grep -qx "$NAME"; then
  echo "a snapshot named $NAME exists already" >&2
  exit 2
fi

WORK="$(mktemp -d)"
KEY_ID="" DROPLET_ID=""
cleanup() {
  status=$?
  if [ "$status" -ne 0 ] && [ "${KEEP_ON_FAILURE:-}" = 1 ] && [ -n "$DROPLET_ID" ]; then
    echo "!! failed; kept droplet $DROPLET_ID and key $KEY_ID. Log in with:" >&2
    echo "   ssh -i $WORK/key -o UserKnownHostsFile=$WORK/known_hosts root@${IP:-?}" >&2
    echo "   Delete both when done: doctl compute droplet delete -f $DROPLET_ID; doctl compute ssh-key delete -f $KEY_ID" >&2
    exit "$status"
  fi
  [ -z "$DROPLET_ID" ] || doctl compute droplet delete -f "$DROPLET_ID" > /dev/null || echo "!! could not delete droplet $DROPLET_ID" >&2
  [ -z "$KEY_ID" ] || doctl compute ssh-key delete -f "$KEY_ID" > /dev/null || echo "!! could not delete SSH key $KEY_ID" >&2
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

echo "==> one-off SSH key"
ssh-keygen -q -t ed25519 -N '' -C "seedpod-image-build-$NAME" -f "$WORK/key"
KEY_ID="$(doctl compute ssh-key import "seedpod-image-build-$NAME" --public-key-file "$WORK/key.pub" --format ID --no-header)"

echo "==> droplet from snapshot $BASE ($SIZE, $REGION)"
DROPLET_ID="$(doctl compute droplet create "build-$NAME" --image "$BASE" --size "$SIZE" --region "$REGION" \
  --ssh-keys "$KEY_ID" --tag-name seedpod-image-build --wait --format ID --no-header)"
IP="$(doctl compute droplet get "$DROPLET_ID" --format PublicIPv4 --no-header)"
SSH=(ssh -i "$WORK/key" -o UserKnownHostsFile="$WORK/known_hosts" -o StrictHostKeyChecking=accept-new
     -o BatchMode=yes -o ConnectTimeout=10)

echo "==> wait for SSH on $IP"
for _ in $(seq 60); do
  "${SSH[@]}" "root@$IP" true 2> /dev/null && break
  sleep 5
done
"${SSH[@]}" "root@$IP" 'cloud-init status --wait > /dev/null || true'

echo "==> layer: $LAYER"
if [ "$LAYER" -ef "$HERE/base/setup.sh" ]; then  # the base layer installs these from /tmp; seal.sh removes them
  for f in seedpod-boot seedpod-swap seedpod-swap.service; do
    "${SSH[@]}" "root@$IP" "cat > /tmp/$f" < "$HERE/base/$f"
  done
fi
"${SSH[@]}" "root@$IP" 'cat > /tmp/image.sh' < "$LAYER"
"${SSH[@]}" "root@$IP" 'bash /tmp/image.sh && rm -f /tmp/image.sh'

echo "==> seal"
"${SSH[@]}" "root@$IP" 'bash -s' < "$SEAL"

echo "==> shut down and save $NAME"
# A clean shutdown, so the disk is consistent when the snapshot is taken.
doctl compute droplet-action shutdown "$DROPLET_ID" --wait > /dev/null
doctl compute droplet-action snapshot "$DROPLET_ID" --snapshot-name "$NAME" --wait > /dev/null
doctl compute snapshot list --resource droplet --format ID,Name,Regions,MinDiskSize,Size \
  | awk -v n="$NAME" 'NR == 1 || $2 == n { print "    " $0 }'
echo "==> done. Name the image in a template to use it (DR-0057 decision 3)."
