package dev.matheuscruz.quiff;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.allOf;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.not;

import org.junit.jupiter.api.Test;

import io.quarkus.test.common.WithTestResource;
import io.quarkus.test.junit.QuarkusTest;

@QuarkusTest
@WithTestResource(TempRepoResource.class)
class CompareResourceTest {

    @Test
    void page_loads_the_bundled_frontend_without_a_cdn() {
        given().get("/").then().statusCode(200)
                .body(allOf(containsString("/static/bundle/app-"), not(containsString("cdn.jsdelivr.net"))));
    }

    @Test
    void refs_list_branches_and_default_base() {
        given().get("/api/refs").then().statusCode(200)
                .body("current", is("feature"))
                .body("defaultBase", is("main"))
                .body("branches", hasItem("feature"));
    }

    @Test
    void worktree_includes_commits_staged_unstaged_and_untracked() {
        given().queryParam("base", "main").get("/api/compare").then().statusCode(200)
                .body("commits", hasSize(1))
                .body("commits[0].subject", is("add feature"))
                .body("diff", allOf(
                        containsString("+two staged"),
                        containsString("+feature unstaged"),
                        containsString("+++ b/new.txt")));
    }

    @Test
    void branch_compare_ignores_uncommitted_changes() {
        given().queryParam("base", "main").queryParam("head", "feature").get("/api/compare").then().statusCode(200)
                .body("diff", allOf(containsString("+feature"), not(containsString("staged")),
                        not(containsString("new.txt"))));
    }

    @Test
    void file_returns_lines_at_a_commit_and_in_the_working_tree() {
        given().queryParam("ref", "feature").queryParam("path", "app.txt").get("/api/file").then().statusCode(200)
                .body("lines", contains("one", "two"));
        given().queryParam("ref", "WORKTREE").queryParam("path", "app.txt").get("/api/file").then().statusCode(200)
                .body("lines", contains("one", "two staged"));
    }

    @Test
    void file_rejects_paths_outside_the_repository() {
        for (String path : new String[] { "../outside.txt", "/etc/hosts", "dir/../../outside.txt" }) {
            given().queryParam("ref", "WORKTREE").queryParam("path", path).get("/api/file").then().statusCode(400);
            given().queryParam("ref", "feature").queryParam("path", path).get("/api/file").then().statusCode(400);
        }
        given().queryParam("ref", "feature").queryParam("path", "missing.txt").get("/api/file").then().statusCode(404);
        given().queryParam("ref", "WORKTREE").queryParam("path", "missing.txt").get("/api/file").then().statusCode(404);
    }

    @Test
    void raw_returns_bytes_with_a_content_type_at_a_commit_and_in_the_working_tree() {
        byte[] image = given().queryParam("ref", "feature").queryParam("path", "logo.png").get("/api/raw").then()
                .statusCode(200)
                .contentType("image/png")
                .header("Content-Security-Policy", containsString("sandbox"))
                .header("X-Content-Type-Options", "nosniff")
                .extract().asByteArray();
        assertArrayEquals(TempRepoResource.IMAGE, image);
        given().queryParam("ref", "WORKTREE").queryParam("path", "app.txt").get("/api/raw").then().statusCode(200)
                .contentType(containsString("text/plain"))
                .body(is("one\ntwo staged\n"));
    }

    @Test
    void raw_rejects_paths_outside_the_repository() {
        given().queryParam("ref", "WORKTREE").queryParam("path", "../outside.txt").get("/api/raw").then().statusCode(400);
        given().queryParam("ref", "feature").queryParam("path", "/etc/hosts").get("/api/raw").then().statusCode(400);
        given().queryParam("ref", "feature").queryParam("path", "missing.png").get("/api/raw").then().statusCode(404);
    }

    @Test
    void compares_branches_with_a_hash_in_the_name() {
        given().queryParam("base", "main").queryParam("head", "fix/#12").get("/api/compare").then().statusCode(200)
                .body("diff", containsString("+feature"));
    }

    @Test
    void rejects_option_like_refs() {
        given().queryParam("base", "--output=/tmp/x").get("/api/compare").then().statusCode(400);
        given().queryParam("base", "does-not-exist").get("/api/compare").then().statusCode(400);
        given().queryParam("base", "main~1").get("/api/compare").then().statusCode(400);
        given().queryParam("base", "main@{1}").get("/api/compare").then().statusCode(400);
    }
}
