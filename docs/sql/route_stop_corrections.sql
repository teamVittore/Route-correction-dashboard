-- =====================================================================================
-- route_stop_corrections  (PostgreSQL)
-- =====================================================================================
-- One row per stop of a route. Names and district are NOT copied: they are joined from
-- routes / route_location_mapping / locations. Only the original coordinates are copied, so the
-- "before" position survives if corrections are later written back to locations.
-- Match the id types to routes.id / locations.id if they are BIGINT.
-- =====================================================================================

CREATE TABLE route_stop_corrections (
    route_id             INTEGER        NOT NULL REFERENCES routes(id),
    stop_index           INTEGER        NOT NULL,          -- route_location_mapping."index"
    location_id          INTEGER        NOT NULL REFERENCES locations(id),
    latitude             NUMERIC(10,7)  NOT NULL,          -- original, copied from locations
    longitude            NUMERIC(10,7)  NOT NULL,
    corrected_latitude   NUMERIC(10,7),                    -- NULL = stop not moved
    corrected_longitude  NUMERIC(10,7),
    PRIMARY KEY (route_id, stop_index)
);


-- Copy the existing stops (all districts; add the district filter to limit it) ---------
INSERT INTO route_stop_corrections (route_id, stop_index, location_id, latitude, longitude)
SELECT r.id, rlm."index", l.id, l.latitude, l.longitude
FROM routes r
JOIN route_location_mapping rlm ON rlm.route_id = r.id AND rlm.is_active = TRUE
JOIN locations l               ON l.id = rlm.location_id
WHERE r.is_active = TRUE
  AND COALESCE(r.is_test_route, FALSE) = FALSE
  -- AND r.start_location IN (SELECT id FROM locations WHERE district_id = 1)
ON CONFLICT (route_id, stop_index) DO NOTHING;


-- Record a correction (one row of the uploaded CSV) -----------------------------------
-- UPDATE route_stop_corrections
-- SET corrected_latitude = 8.6688830, corrected_longitude = 76.7839200
-- WHERE route_id = 199 AND stop_index = 0;


-- GET /api/route-correction/corrected-routes[?district_id=<id>] ------------------------
-- Returns the column names the dashboard reads (stop_index is returned as stop_sequence).
-- SELECT sl.district_id,
--        c.route_id, r.name AS route_name, c.stop_index AS stop_sequence,
--        c.location_id, l.name AS location_name,
--        c.latitude, c.longitude, c.corrected_latitude, c.corrected_longitude
-- FROM route_stop_corrections c
-- JOIN routes r     ON r.id  = c.route_id
-- JOIN locations l  ON l.id  = c.location_id
-- JOIN locations sl ON sl.id = r.start_location
-- WHERE (:district_id IS NULL OR sl.district_id = :district_id)
--   AND c.route_id IN (SELECT route_id FROM route_stop_corrections WHERE corrected_latitude IS NOT NULL)
-- ORDER BY c.route_id, c.stop_index;
