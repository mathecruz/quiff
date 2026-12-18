# Rebuilds the jar that bin/quiff runs.
.PHONY: build test test-js clean

build:
	mvn -q package -DskipTests

test:
	mvn -q verify

# Tests of the page's pure JavaScript modules. Needs Node and node_modules from a prior `mvn package`.
test-js:
	node --test "src/test/js/*.test.js"

clean:
	mvn -q clean
