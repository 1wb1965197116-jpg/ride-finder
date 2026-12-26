# Ride Finder Pro

A mobile-first, standalone transportation discovery prototype. It is independent of RoadGuardian AI. No RoadGuardian code, database, GPS stream, or tracking integration is included.

## Current release
- Pickup entry and an optional one-time current-location request.
- Destination lookup using OpenStreetMap Nominatim.
- Uber and Lyft launch links. The user confirms pickup, vehicle class (including XL/larger options where offered), availability, passenger details, and final fare inside the provider app.
- Local discovery searches for taxis, airport cars, vans, shuttles, limousines, private drivers, group transport, and accessible rides.
- A device-local provider list with phone, website, optional published fare, service area, and verification notes.
- No background location tracking, sign-in, automatic trip history, fare claims, or API secrets in the browser.

## Important limitations
This is a first static release, not yet the full nationwide verified provider network or owner-managed multi-user directory. Saved providers live only in the current browser/device. Google search results and provider details must be independently checked. No live Uber/Lyft fare or availability API is connected. Prices are not fabricated or estimated. A blank price means unknown.

## Run locally
Open `index.html` through a local HTTP server or HTTPS host. Browser geolocation requires a secure context (HTTPS or localhost).

## Deploy later
A Render Static Site can use this repository, branch `main`, build command `echo "No build step required"`, and publish directory `.`. Deployment is intentionally deferred until the owner chooses a Render plan/workspace solution. Do not replace or delete existing Render services to make room.

## Privacy and third-party services
- Current location is requested only after the user taps the location button.
- Destination searches send the typed destination to OpenStreetMap Nominatim.
- Local provider searches open Google Search in a new tab.
- Uber and Lyft links open provider websites/apps; their own terms and privacy policies apply.

## Next development phase
1. Secure backend and owner authentication.
2. Shared nationwide provider directory with moderation and verification dates.
3. Verified published fare records with source, date, currency, route scope, and passenger/vehicle conditions.
4. Cheapest-first comparison only among genuinely comparable, current verified prices; unknown-price options remain clearly marked.
5. Tests, monitoring, abuse protection, and an owner-approved deployment.
6. Optional RoadGuardian link later, by a simple link only after explicit approval.
