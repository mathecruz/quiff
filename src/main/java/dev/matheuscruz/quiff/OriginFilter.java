package dev.matheuscruz.quiff;

import jakarta.enterprise.event.Observes;

import io.quarkus.vertx.http.runtime.filters.Filters;
import io.vertx.core.http.HttpMethod;

/**
 * Other web pages must not be able to start Claude runs or call quiff's MCP tools: requests to those paths that come
 * from a page on another origin are refused. Clients that send no Origin (the claude CLI, curl) are let through.
 * Saving a file (PUT /api/file) is stricter: only quiff's own page may do it, so a missing Origin is refused too.
 */
public class OriginFilter {

    void register(@Observes Filters filters) {
        filters.register(rc -> {
            String path = rc.normalizedPath();
            String origin = rc.request().getHeader("Origin");
            // Any write to /api/file, including spellings the router also accepts ("/api/file/", "/api/file;x").
            HttpMethod method = rc.request().method();
            boolean save = path.startsWith("/api/file") && method != HttpMethod.GET && method != HttpMethod.HEAD;
            boolean guarded = path.startsWith("/api/ask") || path.startsWith("/mcp");
            if (save || (origin != null && guarded)) {
                int port = rc.request().localAddress().port();
                if (!("http://localhost:" + port).equals(origin) && !("http://127.0.0.1:" + port).equals(origin)) {
                    rc.response().setStatusCode(403).end("Forbidden origin: " + origin);
                    return;
                }
            }
            rc.next();
        }, 100);
    }
}
