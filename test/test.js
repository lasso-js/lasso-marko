"use strict";
var expect = require("chai").expect;
var nodePath = require("path");
var fs = require("fs");
var vm = require("node:vm");

var markoPlugin = require("../"); // Load this module just to make sure it works
var compiler = require("@marko/compiler");
var lasso = require("lasso");

var config = {
  fileWriter: {
    fingerprintsEnabled: false,
    outputDir: nodePath.join(__dirname, "static"),
  },
  bundlingEnabled: true,
  require: {
    includeClient: false,
  },
  plugins: [markoPlugin],
};

describe("lasso-marko", function () {
  beforeEach(function () {
    lasso.clearCaches();
  });

  it("should bundle a simple marko template", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "simple",
        dependencies: [
          nodePath.join(__dirname, "fixtures/simple/template.marko"),
        ],
        from: nodePath.join(__dirname, "fixtures/simple"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(nodePath.join(__dirname, "static/simple.js"), {
          encoding: "utf8",
        });
        expect(JS).to.contain("input.name");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle a simple marko template loaded using require", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "require",
        dependencies: ["require: ./template.marko"],
        from: nodePath.join(__dirname, "fixtures/simple"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/require.js"),
          { encoding: "utf8" }
        );
        expect(JS).to.contain("input.name");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle a marko dependency tree with meta data", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "simple-meta",
        dependencies: [
          nodePath.join(__dirname, "fixtures/meta-stateful/stateful.marko"),
        ],
        from: nodePath.join(__dirname, "fixtures/meta-stateful"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/simple-meta.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/simple-meta.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.contain("stateful.marko");
        expect(JS).to.contain("input.name");
        expect(JS).to.contain("TEST");
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle a marko dependency tree with meta data that uses require", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "require-meta",
        dependencies: ["require: ./stateful.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-stateful"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/require-meta.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/require-meta.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.contain("stateful.marko");
        expect(JS).to.contain("input.name");
        expect(JS).to.contain("TEST");
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle the styles of templates lasso has cached for another lasso", function () {
    // Lasso's caches outlive a lasso and its plugin's compiler, as its disk
    // caches outlive a production process. An inspection cache hit still
    // needs the files matching the source fingerprint.
    var from = nodePath.join(__dirname, "fixtures/meta-stateful");

    return lasso
      .create(config)
      .lassoPage({
        name: "cached-first",
        dependencies: ["require: ./stateful.marko"],
        from: from,
      })
      .then(() =>
        lasso.create(config).lassoPage({
          name: "cached-second",
          dependencies: ["require: ./stateful.marko"],
          from: from,
        })
      )
      .then((lassoPageResult) => {
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/cached-second.css"),
          { encoding: "utf8" }
        );
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  it("refreshes generated styles shared by successive pages", async function () {
    if (process.env.NODE_ENV && process.env.NODE_ENV !== "development")
      this.skip();
    const from = fs.mkdtempSync(nodePath.join(__dirname, "fixtures/shared-"));
    const myLasso = lasso.create(config);
    try {
      for (const color of ["red", "blue"]) {
        fs.writeFileSync(
          nodePath.join(from, "page.marko"),
          `style { div { color: ${color} } }\n<div/>`
        );
        await myLasso.lassoPage({
          name: "shared-" + color,
          dependencies: ["require: ./page.marko"],
          from,
        });
        const css = fs.readFileSync(
          nodePath.join(__dirname, `static/shared-${color}.css`),
          "utf8"
        );
        expect(css).to.contain(color);
      }
    } finally {
      fs.rmSync(from, { recursive: true, force: true });
      await lasso.flushAllCaches();
    }
  });

  // `marko-hydrate` puts what it registers for a mixed page in a generated script.
  for (const type of ["require", "marko-hydrate"]) {
    it(`rebuilds a page from ${type} that Lasso cached before it changed`, async function () {
      // A new Lasso reads what an earlier process left in the disk cache.
      const from = fs.mkdtempSync(
        nodePath.join(__dirname, "fixtures/changed-")
      );
      const cacheDir = nodePath.join(from, ".cache");
      const write = (file, code) =>
        fs.writeFileSync(nodePath.join(from, file), code);
      fs.mkdirSync(nodePath.join(from, "components"));
      try {
        for (const name of ["before", "after"]) {
          const tag = `components/${name}-tag`;
          write(tag + ".marko", '<button onClick("go")/>');
          write(tag + ".component-browser.js", `console.log("${name}")`);
          write("page.marko", `<const/n=1/>\n<div>\${n}</div>\n<${name}-tag/>`);
          lasso.clearCaches();
          const page = await lasso.create({ ...config, cacheDir }).lassoPage({
            name: "changed-" + name,
            dependencies: [type + ": ./page.marko"],
            from,
          });
          const js = fs.readFileSync(page.getJavaScriptFiles()[0], "utf8");
          expect(js).to.contain(`console.log("${name}")`);
          await lasso.flushAllCaches();
        }
      } finally {
        fs.rmSync(from, { recursive: true, force: true });
      }
    });
  }

  it("keeps a template's code with its styles across overlapping builds", async function () {
    if (process.env.NODE_ENV && process.env.NODE_ENV !== "development")
      this.skip();
    const { text } = require("node:stream/consumers");
    const from = fs.mkdtempSync(nodePath.join(__dirname, "fixtures/overlap-"));
    const path = nodePath.join(from, "page.marko");
    const myLasso = lasso.create(config);
    async function start(color) {
      fs.writeFileSync(
        path,
        `style { div { color: ${color} } }\n<div>${color}</div>`
      );
      const context = myLasso.createLassoContext({});
      myLasso.emit("beforeBuildPage", { context });
      const handler = myLasso.dependencies.getRequireHandler(path, context);
      await handler.init();
      const [style] = await handler.getDependencies();
      expect(style.code).to.contain(color);
      return handler;
    }
    try {
      const first = await start("red");
      const second = await start("blue");
      expect(await text(first.createReadStream())).to.contain("red");
      expect(await text(second.createReadStream())).to.contain("blue");
    } finally {
      fs.rmSync(from, { recursive: true, force: true });
      await lasso.flushAllCaches();
    }
  });

  it("should bundle a simple marko dependency tree that uses dependencies", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "dependencies",
        dependencies: ["marko-dependencies: ./stateful.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-stateful"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/dependencies.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/dependencies.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.not.contain("stateful.marko");
        expect(JS).to.not.contain("input.name");
        expect(JS).to.contain("TEST");
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle a simple marko dependency tree that uses hydrate", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "hydrate",
        dependencies: ["marko-hydrate: ./stateful.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-stateful"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.not.contain("input.name");
        expect(JS).to.contain("TEST");
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle a simple marko dependency tree that uses hydrate with a custom runtimeId", function () {
    var myLasso = lasso.create(
      Object.assign({}, config, {
        plugins: [
          {
            plugin: markoPlugin,
            config: { runtimeId: "test" },
          },
        ],
      })
    );

    return myLasso
      .lassoPage({
        name: "hydrate-runtimeid",
        dependencies: ["marko-hydrate: ./stateful.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-stateful"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate-runtimeid.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate-runtimeid.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.not.contain("input.name");
        expect(JS).to.contain("TEST");
        expect(CSS).to.contain("blue");
        expect(CSS).to.contain("red");
        return lasso.flushAllCaches();
      });
  });

  for (const runtimeId of [undefined, "test"]) {
    it(`initializes the components of a hydrated page with runtimeId ${runtimeId}`, async function () {
      const page = await lasso
        .create({
          ...config,
          plugins: [{ plugin: markoPlugin, config: { runtimeId } }],
        })
        .lassoPage({
          name: "hydrate-init",
          dependencies: ["marko-hydrate: ./split.marko"],
          from: nodePath.join(__dirname, "fixtures/meta-split"),
        });
      const js = fs.readFileSync(page.getJavaScriptFiles()[0], "utf8");
      expect(js).to.contain(`.init)(${runtimeId ? `"${runtimeId}"` : ""})`);
      await lasso.flushAllCaches();
    });
  }

  it("should bundle the browser.json of each component a required template renders", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "require-children",
        dependencies: ["require: ./page.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-children"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/require-children.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/require-children.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.contain("STATEFUL_MANIFEST");
        expect(JS).to.contain("SPLIT_MANIFEST");
        expect(JS).to.contain("INSTALLED_MANIFEST");
        expect(CSS).to.contain("purple");
        expect(CSS).to.contain("green");
        return lasso.flushAllCaches();
      });
  });

  it("should bundle the browser.json of each component a hydrated page reaches", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "hydrate-children",
        dependencies: ["marko-hydrate: ./page.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-children"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate-children.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/hydrate-children.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.contain("STATEFUL_MANIFEST");
        expect(JS).to.contain("SPLIT_MANIFEST");
        expect(JS).to.contain("SPLIT_MOUNT");
        expect(JS).to.contain("STATIC_MANIFEST");
        expect(JS).to.contain("INSTALLED_MANIFEST");
        expect(CSS).to.contain("purple");
        expect(CSS).to.contain("green");
        return lasso.flushAllCaches();
      });
  });

  it("adds a style-only entry without emitting a script", async function () {
    const page = await lasso.create(config).lassoPage({
      name: "style-only",
      dependencies: ["marko-hydrate: ./styled.marko"],
      from: nodePath.join(__dirname, "fixtures/simple"),
    });
    const css = fs.readFileSync(
      nodePath.join(__dirname, "static/style-only.css"),
      "utf8"
    );
    expect(css).to.contain("color: teal");
    expect(page.getBodyHtml()).to.not.contain("<script");
    await lasso.flushAllCaches();
  });

  it("resolves urls in styles from the template", async function () {
    const page = await lasso.create(config).lassoPage({
      name: "style-url",
      dependencies: ["marko-hydrate: ./image.marko"],
      from: nodePath.join(__dirname, "fixtures/simple"),
    });
    const css = fs.readFileSync(page.getCSSFiles()[0], "utf8");
    expect(css).to.match(/url\('[^']*\/fixtures\/simple\/image\.svg'\)/);
    await lasso.flushAllCaches();
  });

  it("keeps the files of equal styles from different templates", async function () {
    const page = await lasso.create(config).lassoPage({
      name: "same-style",
      dependencies: ["require: ./one/box.marko", "require: ./two/box.marko"],
      from: nodePath.join(__dirname, "fixtures/same-style"),
    });
    const [file] = page.getCSSFiles();
    const images = Array.from(
      fs.readFileSync(file, "utf8").matchAll(/url\('([^']+)'\)/g),
      ([, url]) =>
        fs.readFileSync(nodePath.join(nodePath.dirname(file), url), "utf8")
    );
    expect(images).to.have.length(2);
    expect(images[0]).to.contain('id="one"');
    expect(images[1]).to.contain('id="two"');
    await lasso.flushAllCaches();
  });

  it("skips empty styles", async function () {
    const page = await lasso.create(config).lassoPage({
      name: "empty-style",
      dependencies: ["marko-hydrate: ./empty.marko"],
      from: nodePath.join(__dirname, "fixtures/simple"),
    });
    expect(page.getCSSFiles()).to.be.empty;
    await lasso.flushAllCaches();
  });

  for (const [template, bundlingEnabled] of [
    ["page", true],
    ["page", false],
    ["interactive", true],
  ]) {
    const interactive = template === "interactive";
    const name = `mixed-${template}-${bundlingEnabled ? "bundle" : "files"}`;
    it(`runs the generated modules for ${name}`, async function () {
      const myLasso = lasso.create({
        ...config,
        bundlingEnabled,
        require: { includeClient: true },
      });
      const page = await myLasso.lassoPage({
        name,
        dependencies: [`marko-hydrate: ./${template}.marko`],
        from: nodePath.join(__dirname, "fixtures/mixed"),
      });
      const read = (file) => fs.readFileSync(file, "utf8");
      if (!interactive) {
        expect(page.getCSSFiles().map(read).join("")).to.contain("color: teal");
      }

      // Execute the generated entries with Lasso's own loader. Stub the DOM
      // runtime and page render so registration and both inits can be observed.
      const js = page.getJavaScriptFiles().map(read).join("\n");
      const window = {};
      window.window = window;
      vm.runInNewContext(js, window);
      const calls = [];
      function stub(pattern, value) {
        window.$_mod.def(js.match(pattern)[1], value);
      }
      stub(/\$_mod\.def\("([^"]+\/runtime\/components\/index)"/, {
        register(id, component) {
          calls.push(component.go());
        },
        init() {
          calls.push("class");
        },
      });
      if (interactive) {
        stub(/\$_mod\.def\("([^"]+\/dist\/(?:debug\/)?dom)"/, {
          init() {
            calls.push("tags");
          },
        });
        stub(/\$_mod\.def\("([^"]+\/mixed\/interactive.marko)"/, {});
      }
      window.$_mod.ready();
      expect(calls).to.deep.equal(
        interactive ? ["clicked", "tags", "class"] : ["clicked", "class"]
      );
      await lasso.flushAllCaches();
    });
  }

  for (const env of [
    { NODE_ENV: "development" },
    { NODE_ENV: "production" },
    { NODE_ENV: "development", MARKO_DEBUG: "false" },
    { NODE_ENV: "production", MARKO_DEBUG: "true" },
  ]) {
    it(`gives a template the id the server does with ${JSON.stringify(env)}`, async function () {
      const from = nodePath.join(__dirname, "fixtures/meta-split");
      const path = nodePath.join(from, "split.marko");
      const known = [nodePath.join(from, "other.marko"), path];
      const { NODE_ENV = "", MARKO_DEBUG = "" } = process.env;
      Object.assign(process.env, { MARKO_DEBUG: "" }, env);
      try {
        for (const optimize of [undefined, true, false]) {
          for (const optimizeKnownTemplates of [undefined, known]) {
            lasso.clearCaches();
            const myLasso = lasso.create(config);
            // An app can configure the compiler after it creates Lasso.
            const options = { optimize, optimizeKnownTemplates };
            compiler.configure({ ...options, cache: new Map() });
            const page = await myLasso.lassoPage({
              name: "server-id",
              dependencies: ["marko-hydrate: ./split.marko"],
              from,
            });
            const js = fs.readFileSync(page.getJavaScriptFiles()[0], "utf8");
            const { id } = compiler.compileFileSync(path).meta;
            expect(js, JSON.stringify(options)).to.contain(
              `.register)(${JSON.stringify(id)}`
            );
          }
        }
      } finally {
        compiler.configure({});
        Object.assign(process.env, { NODE_ENV, MARKO_DEBUG });
        await lasso.flushAllCaches();
      }
    });
  }

  it("compiles with the server's translator", async function () {
    // Without it, a template that is valid in both APIs is a Class one.
    const from = nodePath.join(__dirname, "fixtures/mixed");
    try {
      const myLasso = lasso.create(config);
      compiler.configure({
        cache: new Map(),
        translator: "@marko/runtime-tags/translator",
      });
      const server = compiler.compileFileSync(
        nodePath.join(from, "either.marko")
      ).code;
      const [, effect] = server.match(/_script\([$\w]+, ("[^"]+")/);
      const page = await myLasso.lassoPage({
        name: "translator",
        dependencies: ["marko-hydrate: ./either.marko"],
        from,
      });
      const js = fs.readFileSync(page.getJavaScriptFiles()[0], "utf8");
      expect(js).to.contain(`._script)(${effect}, `);
    } finally {
      compiler.configure({});
      await lasso.flushAllCaches();
    }
  });

  for (const type of ["marko-hydrate", "marko-dependencies"]) {
    it(`resolves ${type} from a relative directory`, async function () {
      // A new directory, as Lasso caches what an absolute `from` resolved.
      const from = fs.mkdtempSync(
        nodePath.join(__dirname, "fixtures/relative-")
      );
      try {
        fs.writeFileSync(
          nodePath.join(from, "page.marko"),
          'import "./page.css"\n<div/>'
        );
        fs.writeFileSync(
          nodePath.join(from, "page.css"),
          "div { color: teal }"
        );
        const page = await lasso.create(config).lassoPage({
          name: "relative-" + type,
          dependencies: [type + ": ./page.marko"],
          from: nodePath.relative(process.cwd(), from),
        });
        const css = fs.readFileSync(page.getCSSFiles()[0], "utf8");
        expect(css).to.contain("teal");
      } finally {
        fs.rmSync(from, { recursive: true, force: true });
        await lasso.flushAllCaches();
      }
    });
  }

  for (const [name, version] of [
    ["marko", "5.43.7"],
    ["marko", "6.6.0"],
    ["@marko/compiler", "5.45.0"],
  ]) {
    it(`names the versions it found with ${name}@${version}`, function () {
      const pkg = require(name + "/package.json");
      const installed = pkg.version;
      const path = require.resolve("../");
      const loaded = require.cache[path];
      delete require.cache[path];
      pkg.version = version;
      try {
        expect(() => require("../")).to.throw(
          `requires marko@^5.44.0 and @marko/compiler@^5.46.0, but found marko@${
            require("marko/package.json").version
          } and @marko/compiler@${
            require("@marko/compiler/package.json").version
          }`
        );
      } finally {
        pkg.version = installed;
        require.cache[path] = loaded;
      }
    });
  }

  it("hydrates a page whose resolver another plugin used first", async function () {
    const page = await lasso
      .create({
        ...config,
        plugins: [
          markoPlugin,
          (myLasso) =>
            myLasso.on("beforeLassoPage", ({ context }) =>
              context.getResolver()
            ),
        ],
      })
      .lassoPage({
        name: "early-resolver",
        dependencies: ["marko-hydrate: ./interactive.marko"],
        from: nodePath.join(__dirname, "fixtures/mixed"),
      });
    const js = fs.readFileSync(page.getJavaScriptFiles()[0], "utf8");
    expect(js).to.contain("interactive.marko");
    await lasso.flushAllCaches();
  });

  for (const type of ["require", "marko-hydrate"]) {
    it(`builds a shared bundle with ${type} before any page`, async function () {
      const myLasso = lasso.create({
        ...config,
        bundles: [
          {
            name: "shared",
            dependencies: [
              `${type}: ${nodePath.join(__dirname, "fixtures/meta-split/split.marko")}`,
            ],
          },
        ],
      });
      const mappings = await myLasso.createAppBundleMappings(
        myLasso.config.getPageBundleSetConfig("shared-first"),
        myLasso.createLassoContext({})
      );
      expect(Object.keys(mappings.dependencyToBundleMapping)).to.not.be.empty;
      await lasso.flushAllCaches();
    });
  }

  it("keeps the resolver of a plugin listed after it", async function () {
    const resolved = [];
    await lasso
      .create({
        ...config,
        plugins: [
          markoPlugin,
          (myLasso) => {
            myLasso.config.setResolver({
              postResolve: ({ path }) => resolved.push(path),
            });
          },
        ],
      })
      .lassoPage({
        name: "later-resolver",
        dependencies: ["marko-hydrate: ./interactive.marko"],
        from: nodePath.join(__dirname, "fixtures/mixed"),
      });
    expect(resolved).to.include(
      nodePath.join(__dirname, "fixtures/mixed/interactive.marko")
    );
    await lasso.flushAllCaches();
  });

  it("should bundle a split component with its dependencies", function () {
    var myLasso = lasso.create(config);

    return myLasso
      .lassoPage({
        name: "dependencies",
        dependencies: ["marko-dependencies: ./split.marko"],
        from: nodePath.join(__dirname, "fixtures/meta-split"),
      })
      .then((lassoPageResult) => {
        var JS = fs.readFileSync(
          nodePath.join(__dirname, "static/dependencies.js"),
          { encoding: "utf8" }
        );
        var CSS = fs.readFileSync(
          nodePath.join(__dirname, "static/dependencies.css"),
          { encoding: "utf8" }
        );
        expect(JS).to.not.contain("TEMPLATE");
        expect(JS).to.contain("TEST");
        expect(JS).to.contain("MOUNT");
        expect(JS).to.match(/\.register\)\("/);
        expect(JS).to.not.match(/\.init\)\(/);
        expect(CSS).to.contain("blue");
        return lasso.flushAllCaches();
      });
  });
});
