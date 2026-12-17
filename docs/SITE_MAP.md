# Site map

Open **Dashboard → Site map**. If you previously saved a layout, choose **Customize dashboard**, select **Show site map** and save. The map and IP address grid are independent widgets. Switch inventory branches to compare planned locations with main.

Select a pin to see its site, address, region, status and counts of devices, racks, locations, directly site-scoped prefixes and clusters. The site name opens its record. Device, rack and location counts open filtered lists. Use the selector for overlapping pins and unmapped sites. Select **Fit sites** to reset the map. Drag the map or focus it and use arrow keys to pan.

## Locate a site

1. Under **Organization → Sites**, add or edit a site. Choose a region if applicable. A region groups records and has no assumed coordinates.
2. Enter physical address and latitude/longitude. Alternatively, paste a decimal coordinate pair or a full Google Maps place URL with coordinates into **Map pin** and choose **Set pin**. Review the populated values and save. Latitude ranges from −90 to 90 and longitude from −180 to 180. Precision is six decimal places.
3. Check the site map. A stored coordinate pair takes precedence. With no coordinates, an unambiguous city and state or country such as `Denver, CO, USA` can supply an **approximate city center**. Street addresses are never automatically sent to a remote provider. Ambiguous, unknown or incomplete locations remain in the selector.
4. **Open in Google Maps** follows a [Google Maps search URL](https://developers.google.com/maps/documentation/urls/get-started). This explicitly shares the selected coordinates or address with Google. It opens in the current tab. Use Back to return. Short links and arbitrary viewport centers are unsuitable for accurate placement.

## Data and limits

`GET /api/dcim/site-map/` returns the selected inventory and uses the usual branch header. Pin precision is `coordinates` or `city`. A null point means that the operator should supply coordinates. The map is a local overview. It does not contain street tiles, routing or parcel boundaries. Sites sharing a location can be selected individually. Counts reflect direct site relationships.

The [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) public-domain data comes from [version 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson). The generator verifies the hashes of `ne_110m_admin_0_countries.geojson`, `ne_50m_admin_1_states_provinces_lines.geojson` and `ne_10m_populated_places_simple.geojson`. Place the three source files in `artifacts/` and run `node tools/map-data.ts` to reproduce the vector background and local index of 7,342 places.

The optional topology demonstration uses fictional campuses at three US city centers. It adds a second rack and a cluster with two VMs at each campus. Run `node dist/demo-topology.js` with the same opt-in and database configuration used for the demonstration inventory. Subsequent runs leave existing records in place.
