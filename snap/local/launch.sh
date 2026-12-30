#!/bin/sh
exec "$SNAP/app/kobichat" --no-sandbox --ozone-platform=x11 "$@"
