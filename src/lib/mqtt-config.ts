// Use secure WebSocket (wss://) in production (Railway, HTTPS), plain ws in development
export const MQTT_BROKER = import.meta.env.PROD
  ? 'wss://broker.emqx.io:8084/mqtt'
  : 'ws://broker.emqx.io:8083/mqtt';
