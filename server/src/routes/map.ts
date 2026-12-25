import { Router, static as serveStatic } from 'express';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DEMO_MODE } from '../lib.js';

/**
 * /map-picker: a small full-screen map the customer app shows inside a WebView. The pin stays in the middle and
 * the map moves under it; every stop posts {lat,lng} to the app. Uses OpenStreetMap, so no Google Maps key or billing.
 */
export const mapRouter = Router();

const leafletDir = path.dirname(createRequire(import.meta.url).resolve('leaflet/dist/leaflet.js'));
mapRouter.use('/vendor/leaflet', serveStatic(leafletDir, { maxAge: '30d', index: false }));

const UDAIPUR = { lat: 24.5854, lng: 73.7125 };
const num = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};

mapRouter.get('/map-picker', (req, res) => {
  const lat = num(req.query.lat, -90, 90);
  const lng = num(req.query.lng, -180, 180);
  const start = lat !== null && lng !== null ? { lat, lng, zoom: 18 } : { ...UDAIPUR, zoom: 13 };
  // OpenStreetMap requires a truthful Referer, which the site-wide "no-referrer" policy would strip.
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org${DEMO_MODE ? '' : "; frame-ancestors 'none'"}`,
  );
  if (DEMO_MODE) res.removeHeader('X-Frame-Options'); // the browser demo shows this page in an iframe
  res.type('html').send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>Choose location</title>
<link rel="stylesheet" href="/vendor/leaflet/leaflet.css"><script src="/vendor/leaflet/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;background:#e5e5e5}
#pin{position:fixed;left:50%;top:50%;width:34px;height:46px;margin:-46px 0 0 -17px;z-index:1000;pointer-events:none;filter:drop-shadow(0 3px 3px rgba(0,0,0,.35))}
#dot{position:fixed;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;border-radius:50%;background:rgba(0,0,0,.45);z-index:999;pointer-events:none}</style></head>
<body><div id="map"></div><div id="dot"></div>
<svg id="pin" viewBox="0 0 34 46"><path d="M17 0C7.6 0 0 7.6 0 17c0 12 17 29 17 29s17-17 17-29C34 7.6 26.4 0 17 0z" fill="#0a0a0a"/><circle cx="17" cy="17" r="6.5" fill="#fff"/></svg>
<script>
var map = L.map('map', { inertia: false, fadeAnimation: false, bounceAtZoomLimits: false }).setView([${start.lat}, ${start.lng}], ${start.zoom});
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
function send() {
  var c = map.getCenter();
  var msg = JSON.stringify({ type: 'pin', lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) });
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(msg);
  else if (window.parent !== window) window.parent.postMessage(msg, '*');
}
map.on('moveend', send); send();
</script></body></html>`);
});
