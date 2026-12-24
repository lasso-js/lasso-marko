"use strict";

const { createRequire } = require("node:module");
const nodePath = require("path");
// Client entries containing only extracted styles need no browser script.
const stylesOnly =
  /^(?:"use strict";\s*)?(?:require\("(?:[^"\\]|\\.)*\?marko-virtual=\.[^"]+"\);\s*)*$/;
const generated = Symbol("markoFiles");
const isDev = !process.env.NODE_ENV || process.env.NODE_ENV === "development";
const markoVersion = getVersion("marko");
const compilerVersion = getVersion("@marko/compiler");

if (!isVersion5(markoVersion, 44) || !isVersion5(compilerVersion, 46)) {
  throw new Error(
    `lasso-marko@6 requires marko@^5.44.0 and @marko/compiler@^5.46.0, but found marko@${markoVersion} and @marko/compiler@${compilerVersion}. For older versions install lasso-marko@5.`,
  );
}

const { Compiler, isVirtualFile } = require("@marko/compiler/core");
const markoCompiler = require("@marko/compiler");

module.exports = function (lasso, config = {}) {
  if (config.babelConfig) {
    throw new Error(
      'lasso-marko: the "babelConfig" option is no longer supported. To run Babel over compiled templates, add a lasso require transform such as "lasso-babel-transform" with ".marko" and ".marko-js" in its "extensions".',
    );
  }

  const lassoConfig = lasso.config.rawConfig;
  const isMultiFile = !(lassoConfig.bundlingEnabled || lassoConfig.minify);
  // Plugins listed after this one can replace Lasso's resolver.
  lasso.on("lassoConfigured", () => addRuntimeBuiltins(lasso.config));

  const dom = new Map();
  let compiler;
  // Made by the first build, as the app can call `compiler.configure` until then.
  const getCompiler = () =>
    (compiler ??= new Compiler({
      // Picks the API of a template that is valid in both.
      translator: markoCompiler.globalConfig.translator,
      optimize: getServerOptimize(),
      runtimeId: config.runtimeId,
      browserManifests: true,
      // Unbundled output carries them inline.
      sourceMaps: isMultiFile,
    }));

  let refreshing;
  if (isDev) {
    lasso.on("beforeBuildPage", () => {
      // What changed is out of the compiler once this returns, and out of `dom`
      // once it resolves.
      refreshing = getCompiler()
        .project.revalidate()
        .then((stale) => {
          for (const path of stale) dom.delete(path);
        });
    });
  }

  lasso.dependencies.registerRequireExtension("marko-js", {
    async getLastModified() {
      return -1;
    },
    async read(path, context) {
      const file = context[generated]?.get(path);
      if (!file)
        throw new Error(`lasso-marko: missing generated script ${path}`);
      return inlineMap(file.code, file.map, "js");
    },
  });

  // Lasso resolves `url()` from `dir`. It treats styles with the same code as one,
  // but the same `url()` in another template can be another file.
  lasso.dependencies.registerStyleSheetType("marko-css", {
    properties: { virtualPath: "string", dir: "string", code: "string" },
    calculateKey() {
      return this.getPropsKey();
    },
    getDir() {
      return this.dir;
    },
    getSourceFile() {
      return this.virtualPath;
    },
    getLastModified() {
      return -1;
    },
    read() {
      return this.code;
    },
  });

  lasso.dependencies.registerRequireType("marko", {
    async getDependencies(context) {
      if (refreshing) await refreshing;
      let result = dom.get(this.path);
      if (!result) {
        result = getCompiler().compileSync(this.path, {
          output: "dom",
          modules: "cjs",
        });
        dom.set(this.path, result);
      }
      // A second build can invalidate this template before Lasso reads it.
      this.code = inlineMap(result.code, result.map, "js");
      return dependencies(context, result);
    },

    getLastModified() {
      // Fingerprint the generated code, including after a restart.
      return -1;
    },

    async read() {
      return this.code;
    },
  });

  for (const [name, initializes] of [
    ["marko-hydrate", true],
    ["marko-dependencies", false],
  ]) {
    lasso.dependencies.registerPackageType(name, {
      properties: { path: "string" },

      async init() {
        // Lasso keeps a relative `from` relative.
        this.path = nodePath.resolve(this.resolvePath(this.path));
      },

      async getDependencies(context) {
        const result = getCompiler().compileSync(this.path, {
          entry: "client",
          modules: "cjs",
          init: initializes,
        });
        const deps = dependencies(context, result);
        const { code } = result;
        if (!stylesOnly.test(code) || result.files.some(isScript)) {
          const suffix = initializes ? ".hydrate.js" : ".dependencies.js";
          deps.push({
            type: "require",
            run: true,
            virtualModule: {
              path: this.path.slice(0, -".marko".length) + suffix,
              read(_, done) {
                done(null, code);
              },
            },
          });
        }
        return deps;
      },
    });
  }
};

// The server compiles through `@marko/compiler/register`, which reads these from
// `compiler.configure` and `MARKO_CONFIG`. They pick each template's id, so a page
// only hydrates when the browser's compiler has the same.
function getServerOptimize() {
  const { optimize, optimizeKnownTemplates: knownTemplates } =
    markoCompiler.globalConfig;
  return knownTemplates && (optimize ?? optimizesByDefault())
    ? { knownTemplates }
    : optimize;
}

// How the compiler decides when `optimize` is not set.
function optimizesByDefault() {
  const { MARKO_DEBUG, NODE_ENV } = process.env;
  return MARKO_DEBUG
    ? MARKO_DEBUG === "false" || MARKO_DEBUG === "0"
    : !!NODE_ENV && NODE_ENV !== "development";
}

// Lasso predates package exports. Supply the Tags runtime's CommonJS
// targets as fallbacks, keeping any routes the application configured. A page's
// resolver can be created before it is known whether to optimize, so add both.
function addRuntimeBuiltins(lassoConfig) {
  const resolver = lassoConfig.getResolver();
  const builtins = {
    ...(resolver?.builtins || lassoConfig.rawConfig.require?.builtins),
  };
  const { getRuntimeEntryFiles } = require("marko/translator");
  const fromMarko = createRequire(require.resolve("marko/translator"));
  for (const id of [
    ...getRuntimeEntryFiles("dom", false),
    ...getRuntimeEntryFiles("dom", true),
  ]) {
    if (id.startsWith("@marko/runtime-tags/")) {
      builtins[id] ??= fromMarko.resolve(id);
      if (id.endsWith("/dom")) {
        const compat = id + "/compat.feat";
        builtins[compat] ??= fromMarko.resolve(compat);
      }
    }
  }
  lassoConfig.setResolver({ ...resolver, builtins });
}

function getVersion(name) {
  try {
    return require(name + "/package.json").version;
  } catch {
    return "(none)";
  }
}

function isVersion5(version, minMinor) {
  const [major, minor] = version.split(".");
  return major === "5" && minor >= minMinor;
}

function isScript(file) {
  return file.id.endsWith(".js");
}

function dependencies(context, { browserManifests, files }) {
  const deps = [];
  if (browserManifests) {
    for (const path of browserManifests) deps.push({ type: "package", path });
  }
  if (files.length) {
    const modules = context[generated] || registerFiles(context);
    for (const file of files) {
      if (isScript(file)) {
        modules.set(file.id + ".marko-js", file);
      } else if (file.code) {
        const type = nodePath.extname(file.id).slice(1);
        deps.push({
          type,
          virtualPath: file.id,
          code: inlineMap(file.code, file.map, "css"),
          ...(type === "css" &&
            /url\(/i.test(file.code) && {
              type: "marko-css",
              dir: nodePath.dirname(file.id),
            }),
        });
      }
    }
  }
  return deps;
}

// Lasso inspects CommonJS and resolves its requires through the page context.
// Its resolver only consults the filesystem for relative paths. Handle Marko
// requests here and leave every other request to the original resolver.
function registerFiles(context) {
  const resolver = context.getResolver();
  context.resolver = {
    ...resolver,
    resolveCached(request, dir, options) {
      if (!request.includes("?") || !isVirtualFile(request))
        return resolver.resolveCached(request, dir, options);
      const id = nodePath.resolve(dir, request);
      // Styles are already in the page's dependencies. Only scripts need
      // a require handler and an id in the browser.
      return id.endsWith(".js")
        ? { path: id + ".marko-js", clientPath: context.getClientPath(id) }
        : { path: id, voidRemap: true };
    },
  };
  const modules = new Map();
  context[generated] = modules;
  return modules;
}

// Unbundled output carries its source maps inline.
function inlineMap(code, map, lang) {
  if (!map) return code;
  const url = `data:application/json;charset=utf-8;base64,${Buffer.from(
    typeof map === "string" ? map : JSON.stringify(map),
  ).toString("base64")}`;
  return lang === "js"
    ? `${code}\n//# sourceMappingURL=${url}`
    : `${code}\n/*# sourceMappingURL=${url} */`;
}
