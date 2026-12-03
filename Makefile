# Rebuilds the jar that bin/quiff runs.
.PHONY: build test clean

build:
	mvn -q package -DskipTests

test:
	mvn -q verify

clean:
	mvn -q clean
