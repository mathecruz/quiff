package dev.matheuscruz.quiff;

import static io.restassured.RestAssured.given;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.util.HexFormat;

import org.junit.jupiter.api.Test;

import io.quarkus.test.common.WithTestResource;
import io.quarkus.test.junit.QuarkusTest;
import io.restassured.RestAssured;
import io.restassured.specification.RequestSpecification;

@QuarkusTest
@WithTestResource(DocsRepoResource.class)
class SaveFileTest {

    private static final String HEADER = "X-Quiff-Expected-SHA256";

    static String sha(String text) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    static String read(String path) throws Exception {
        return Files.readString(DocsRepoResource.repo.resolve(path));
    }

    /** A save request from quiff's own page. */
    static RequestSpecification fromPage() {
        return given().header("Origin", "http://localhost:" + RestAssured.port).contentType("text/plain; charset=utf-8");
    }

    @Test
    void saves_markdown_and_keeps_bytes_exact() throws Exception {
        String old = read("docs/guide.md");
        fromPage().header(HEADER, sha(old)).queryParam("path", "docs/guide.md").body("# Guide\n\nBye\n")
                .put("/api/file").then().statusCode(204);
        assertEquals("# Guide\n\nBye\n", read("docs/guide.md"));
    }

    @Test
    void keeps_crlf_as_sent() throws Exception {
        fromPage().header(HEADER, sha("= T\r\n\r\nLine\r\n")).queryParam("path", "crlf.adoc").body("= T\r\n\r\nEdited\r\n")
                .put("/api/file").then().statusCode(204);
        assertEquals("= T\r\n\r\nEdited\r\n", read("crlf.adoc"));
    }

    @Test
    void saves_empty_text() throws Exception {
        fromPage().header(HEADER, sha("x\n")).queryParam("path", "empty.md").body(new byte[0])
                .put("/api/file").then().statusCode(204);
        assertEquals(0, Files.size(DocsRepoResource.repo.resolve("empty.md")));
    }

    @Test
    void refuses_when_file_changed_on_disk() throws Exception {
        String before = read("docs/guide.md");
        fromPage().header(HEADER, sha("stale")).queryParam("path", "docs/guide.md").body("overwritten\n")
                .put("/api/file").then().statusCode(409);
        assertEquals(before, read("docs/guide.md"));
    }

    @Test
    void refuses_other_types() throws Exception {
        fromPage().header(HEADER, sha("class Hello {}\n")).queryParam("path", "Hello.java").body("class Evil {}\n")
                .put("/api/file").then().statusCode(400);
        assertEquals("class Hello {}\n", read("Hello.java"));
    }

    @Test
    void refuses_paths_outside_and_symlinks() throws Exception {
        fromPage().header(HEADER, sha("secret\n")).queryParam("path", "../x.md").body("evil\n")
                .put("/api/file").then().statusCode(400);
        fromPage().header(HEADER, sha("secret\n")).queryParam("path", "link.md").body("evil\n")
                .put("/api/file").then().statusCode(400);
        assertEquals("secret\n", Files.readString(DocsRepoResource.outside.resolve("secret.md")));
    }

    @Test
    void refuses_missing_file_and_missing_header() throws Exception {
        fromPage().header(HEADER, sha("")).queryParam("path", "nope.md").body("new\n")
                .put("/api/file").then().statusCode(404);
        String before = read("docs/guide.md");
        fromPage().queryParam("path", "docs/guide.md").body("no header\n")
                .put("/api/file").then().statusCode(400);
        assertEquals(before, read("docs/guide.md"));
    }

    @Test
    void refuses_foreign_or_missing_origin() throws Exception {
        String before = read("docs/guide.md");
        given().header("Origin", "https://evil.example").contentType("text/plain; charset=utf-8")
                .header(HEADER, sha(before)).queryParam("path", "docs/guide.md").body("evil\n")
                .put("/api/file").then().statusCode(403);
        given().contentType("text/plain; charset=utf-8")
                .header(HEADER, sha(before)).queryParam("path", "docs/guide.md").body("evil\n")
                .put("/api/file").then().statusCode(403);
        assertEquals(before, read("docs/guide.md"));
    }

    @Test
    void refuses_foreign_origin_on_path_variants() throws Exception {
        String before = read("docs/guide.md");
        for (String url : new String[] { "/api/file/", "/api/file;x=1" }) {
            given().header("Origin", "https://evil.example").contentType("text/plain; charset=utf-8")
                    .header(HEADER, sha(before)).queryParam("path", "docs/guide.md").body("evil\n")
                    .put(url).then().statusCode(403);
            given().contentType("text/plain; charset=utf-8")
                    .header(HEADER, sha(before)).queryParam("path", "docs/guide.md").body("evil\n")
                    .put(url).then().statusCode(403);
        }
        assertEquals(before, read("docs/guide.md"));
    }

    @Test
    void keeps_file_permissions() throws Exception {
        var file = DocsRepoResource.repo.resolve("docs/guide.md");
        Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-r--r--"));
        fromPage().header(HEADER, sha(read("docs/guide.md"))).queryParam("path", "docs/guide.md").body("# Perms\n")
                .put("/api/file").then().statusCode(204);
        assertEquals("rw-r--r--", PosixFilePermissions.toString(Files.getPosixFilePermissions(file)));
    }
}
