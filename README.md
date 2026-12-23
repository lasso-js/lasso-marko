lasso-marko
===============

`lasso-marko@6` requires `marko@^5.44.0`, `@marko/compiler@^5.46.0` and `lasso@^4`. For older versions use `lasso-marko@5` (marko >= 5, @marko/compiler >= 5.33, Lasso 3 or 4) or `lasso-marko@3`.

Upgrading from version 5? See [Upgrading to version 6](#upgrading-to-version-6).

Plugin for the [Lasso.js](https://github.com/lasso-js/lasso) to support compilation and transport of [Marko](https://github.com/raptorjs/marko) template files. Templates are compiled using the [Marko](https://github.com/raptorjs/marko) compiler that produces a CommonJS module as output.

# Usage

```bash
npm install lasso-marko --save
```

Register the plugin when configuring the lasso. For example:
```js
require('lasso').configure({
    "plugins": [
        ...
        "lasso-marko"
    ]
    ...
});
```

Required Marko templates will automatically be found via static code analysis when loaded, eg like:

```javascript
var template = require('./template.marko').default;

template.render({
        name: 'Frank'
    },
    function(err, output) {
        console.log(output);
    });
```

To explicitly declare templates that may not be discovered via static code analysis of CommonJS modules, you can also choose to declare Marko template dependencies in an `browser.json` file.

```json
{
    "dependencies": [
        "marko-dependencies: ./template.marko"
    ]
}
```

# Compiler settings

The server and the browser must compile a template with the same settings, or the page does not hydrate.

* `translator`, `optimize` and `optimizeKnownTemplates`: the plugin uses what `require("@marko/compiler").configure()` or `MARKO_CONFIG` set. Call `configure()` before the first page builds.
* `runtimeId`: set the plugin's option and render with the same `$global.runtimeId`. Templates with `${...}` in a `<style>` also need it in `configure()`, called before the first template loads:

  ```js
  require("@marko/compiler").configure({ runtimeId: "shop" });

  require("lasso").configure({
      plugins: [{ plugin: "lasso-marko", config: { runtimeId: "shop" } }]
  });

  template.render({ $global: { runtimeId: "shop" } }, callback);
  ```
* `fileSystem`: only the default is supported.

# Upgrading to version 6

**Marko.** Upgrade `marko` to `^5.44.0` and `@marko/compiler` to `^5.46.0` together.

**Marko Widgets.** If you use `marko-widgets`, upgrade it to `^8.1.0`, which needs `marko@^5.44.1` and `@marko/compiler@^5.47.0`.

**Lasso.** Upgrade `lasso` to `^4`. Lasso 3 is no longer supported.

**`babelConfig` is removed.** The plugin throws if it is set. To run Babel over compiled templates, install `lasso-babel-transform` and list `.marko` for templates and `.marko-js` for the scripts generated alongside them. Other require transforms need both too.

```js
require("lasso").configure({
    plugins: ["lasso-marko"],
    require: {
        transforms: [
            {
                transform: "lasso-babel-transform",
                config: {
                    extensions: [".js", ".marko", ".marko-js"],
                    babelOptions: { presets: ["@babel/preset-env"] }
                }
            }
        ]
    }
});
```

**Tags from `compiler.taglib.register()` are not found.** They still work on the server, but the browser build either fails with `Unable to find entry point for custom tag` or, on a page that only hydrates, leaves the tag's component out without an error. Declare them in a `marko.json` instead, which both read. For example, replace this:

```js
require("@marko/compiler").taglib.register(__dirname + "/shared/marko.json", {
    "<g-tag>": { template: "./g-tag.marko" }
});
```

with a `shared/marko.json`:

```json
{
    "<g-tag>": { "template": "./g-tag.marko" }
}
```

and import it from a `marko.json` in the project's root, or in any directory above the templates that use it:

```json
{
    "taglib-imports": ["./shared/marko.json"]
}
```

**Comments stay in bundles that are not minified.** Version 5 removed the comments in a template's JavaScript. Lasso only minifies JavaScript when `minify` or `minifyJS` is `true`, in production too, so set one if comments should not reach the browser.

**`url()` in a template's `style` resolves from the template.** It used to resolve from the project's root. Start the path with `/` for a file from the root.

**Edits in `node_modules` need a restart.** In development, changes to templates in a package copied into `node_modules` show after a restart. So do changes in a linked package that is required by its `node_modules` path, as in `require: some-package/template.marko`. Its tags found through `marko.json` rebuild, as do the project's own files.

# Contributors

* [Patrick Steele-Idem](https://github.com/patrick-steele-idem) (Twitter: [@psteeleidem](http://twitter.com/psteeleidem))
* [Phillip Gates-Idem](https://github.com/philidem/) (Twitter: [@philidem](https://twitter.com/philidem))

# Contribute

Pull Requests welcome. Please submit Github issues for any feature enhancements, bugs or documentation problems.

# License

Apache License v2.0
