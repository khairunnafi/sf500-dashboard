#!/bin/sh
set -e

# Railway provides PORT env var - use it or default to 80
PORT=${PORT:-80}

# Log everything to stdout/stderr so Railway captures it
echo "========================================="
echo "=== Starting nginx startup script ==="
echo "PORT environment variable: $PORT"
echo "========================================="

# Replace port in nginx config
echo "Updating nginx config to listen on port $PORT..."
sed -i "s/listen 80;/listen $PORT;/" /etc/nginx/conf.d/default.conf

# Verify the change
echo "Nginx configured to listen on:"
grep "listen" /etc/nginx/conf.d/default.conf | head -1

# Test nginx configuration
echo "Testing nginx configuration..."
if ! nginx -t; then
    echo "ERROR: Nginx configuration test failed!"
    echo "Current nginx config:"
    cat /etc/nginx/conf.d/default.conf
    exit 1
fi

echo "Nginx configuration is valid. Starting nginx..."

# Start nginx in foreground
exec nginx -g 'daemon off;'

