// Dev → private EMQX on EC2 (plain WS, no TLS needed locally).
// Prod → public broker fallback until EC2 gets a domain + valid TLS cert
//        (browsers block ws:// from HTTPS pages; wss:// with self-signed cert is also rejected).
export const MQTT_BROKER = import.meta.env.PROD
  ? 'wss://broker.emqx.io:8084/mqtt'
  : 'wss://mqtt-dev.redtoneiot.com:8443/mqtt';

// Credentials for the private broker (dev). Not used in prod (public broker is anonymous).
export const MQTT_CREDENTIALS = import.meta.env.PROD
  ? {}
  : { username: 'sf500_dash', password: 'kXX1ozGdnrOMcBzMUadncpqMsME' };
