-- Enable PostGIS extension for geospatial queries
CREATE EXTENSION IF NOT EXISTS postgis;

-- Add PostGIS geography columns & GIST spatial indexes alongside Prisma-managed tables
-- Run after initial Prisma schema migration:
-- ALTER TABLE "AccessibilityFacility" ADD COLUMN IF NOT EXISTS geom geography(Point, 4326);
-- UPDATE "AccessibilityFacility" SET geom = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography WHERE geom IS NULL;
-- CREATE INDEX IF NOT EXISTS idx_facility_geom ON "AccessibilityFacility" USING GIST (geom);

-- ALTER TABLE "AccessibilityReport" ADD COLUMN IF NOT EXISTS geom geography(Point, 4326);
-- UPDATE "AccessibilityReport" SET geom = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography WHERE geom IS NULL;
-- CREATE INDEX IF NOT EXISTS idx_report_geom ON "AccessibilityReport" USING GIST (geom);
