# Home Assistant add-on layer over the fi-fore server image (#125).
# BUILD_FROM comes from build.json: the published image of the repo-root
# Dockerfile, at the version this add-on's config.json declares.
ARG BUILD_FROM
FROM $BUILD_FROM

# The Supervisor mounts /data root-owned; the entry point starts as root only
# long enough to hand it to the `node` user, then drops privileges.
USER root

CMD ["node", "dist/server-ha-addon.js"]
