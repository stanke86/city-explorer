[out:json][timeout:300];
(
  way["highway"]({{bbox}});
  way["building"]({{bbox}});
  way["leisure"]({{bbox}});
  way["landuse"]({{bbox}});
  way["natural"]({{bbox}});
  relation["building"]({{bbox}});
  relation["landuse"]({{bbox}});
  relation["leisure"]({{bbox}});
  node["name"]({{bbox}});
  way["amenity"]["name"]({{bbox}});
);
out geom;
