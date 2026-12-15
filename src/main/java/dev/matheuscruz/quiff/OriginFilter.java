package dev.matheuscruz.quiff;

import jakarta.enterprise.event.Observes;

import io.quarkus.vertx.http.runtime.filters.Filters;

/**
 * Other web pages must not be able to start Claude runs or call quiff's MCP tools: requests to those paths that come
 * from a page on another origin are refused. Clients that send no Origin (the claude CLI, curl) are let through.
 */
public class OriginFilter {

    void register(@Observes Filters filters) {
        filters.register(rc -> {
            String path = rc.normalizedPath();
            String origin = rc.request().getHeader("Origin");
            if (origin != null && (path.startsWith("/api/ask") || path.startsWith("/mcp"))) {
                int port = rc.request().localAddress().port();
                if (!origin.equals("http://localhost:" + port) && !origin.equals("http://127.0.0.1:" + port)) {
                    rc.response().setStatusCode(403).end("Forbidden origin: " + origin);
                    return;
                }
            }
            rc.next();
        }, 100);
    }
}
