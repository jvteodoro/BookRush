import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import process from "node:process";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test("editorial entry offers publishing, then author entry uses product session and shows the form even after list failure", async (t) => {
  let bundle;
  const assets = fileURLToPath(new URL("../dist/assets/", import.meta.url));
  const style = readdirSync(assets)
    .filter((name) => name.endsWith(".css"))
    .map((name) => readFileSync(assets + name, "utf8"))
    .join("\n");
  let outage = false;
  const books = [];
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.url === "/styles.css") {
      res.setHeader("Content-Type", "text/css");
      res.end(style);
      return;
    }
    if (req.url === "/bundle.js") {
      res.setHeader("Content-Type", "application/javascript");
      res.end(bundle);
      return;
    }
    if (!req.url.startsWith("/api/")) {
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<link rel="stylesheet" href="/styles.css"><div id="root"></div><script src="/bundle.js"></script>',
      );
      return;
    }
    let body = Buffer.alloc(0);
    for await (const chunk of req) body = Buffer.concat([body, chunk]);
    calls.push({
      path: req.url,
      method: req.method,
      authorization: req.headers.authorization,
    });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/v1/publisher/review") {
      res.statusCode =
        req.headers.authorization === "Bearer editorial-fixture" ? 200 : 403;
      res.end("[]");
      return;
    }
    if (req.headers.authorization !== "Bearer product-fixture") {
      res.statusCode = 403;
      res.end("{}");
      return;
    }
    if (req.url === "/api/v1/publisher/submissions") {
      if (req.method === "POST") {
        outage = false;
        const draft = {
          id: "entry-draft",
          title: JSON.parse(body).title,
          status: "DRAFT",
        };
        books.push(draft);
        res.end(JSON.stringify(draft));
        return;
      }
      if (outage) {
        res.statusCode = 503;
        res.end("{}");
        return;
      }
      res.end(JSON.stringify(books));
      return;
    }
    res.end(JSON.stringify({ status: "NOT_LINKED", days: 30, items: [] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        if (server.listening) server.close(resolve);
        else resolve();
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await build({
    stdin: {
      contents: `import React from'react';import{createRoot}from'react-dom/client';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{AuthProvider}from'./src/auth/AuthProvider';import{ThemeProvider}from'@bookrush/ui/theme';import{App}from'./src/app/App';createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><React.StrictMode><ThemeProvider><AuthProvider><App/></AuthProvider></ThemeProvider></React.StrictMode></QueryClientProvider>);`,
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    preserveSymlinks: true,
    jsx: "automatic",
    loader: { ".css": "empty", ".svg": "empty", ".png": "dataurl" },
    define: {
      "import.meta.env": JSON.stringify({
        BASE_URL: "/admin/",
        VITE_PUBLIC_APP_URL: base,
      }),
    },
    plugins: [
      {
        name: "fixture-identity",
        setup(builder) {
          builder.onResolve({ filter: /^keycloak-js$/ }, () => ({
            path: "keycloak-js",
            namespace: "fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: `export default class Keycloak{constructor(options){globalThis.fixtureIdentity=options;this.product=options.realm==='bookrush';this.token=this.product?'product-fixture':'editorial-fixture';this.tokenParsed={sub:this.product?'author':'editor',preferred_username:this.product?'Autora':'Editora',groups:this.product?[]:['operators']};}init(options){globalThis.fixtureInitCount=(globalThis.fixtureInitCount||0)+1;if(globalThis.fixtureInitCount>1)throw Error('PKCE init repeated');globalThis.fixtureLogin=options;return Promise.resolve(true);}updateToken(){return Promise.resolve(false);}login(){return Promise.resolve();}logout(){return Promise.resolve();}}`,
            loader: "js",
          }));
        },
      },
    ],
  });
  bundle = result.outputFiles[0].text;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    await page.goto(base + "/admin/publisher");
    await page.getByRole("button", { name: "Publicar um livro" }).waitFor();
    await page.getByText("Nenhum livro aguardando revisão.").waitFor();
    assert.equal(
      await page
        .getByText("Não foi possível carregar suas publicações.", {
          exact: false,
        })
        .count(),
      0,
    );
    assert.equal(
      calls.filter((call) => call.path === "/api/v1/publisher/submissions")
        .length,
      0,
    );
    assert.equal(
      (await page.evaluate(() => globalThis.fixtureIdentity)).realm,
      "bookrush-platform",
    );
    await page.getByRole("button", { name: "Publicar um livro" }).click();
    await page.waitForURL(base + "/admin/author");
    await page.getByLabel("Título do livro").waitFor();
    const identity = await page.evaluate(() => globalThis.fixtureIdentity);
    assert.equal(await page.evaluate(() => globalThis.fixtureInitCount), 1);
    assert.equal(identity.realm, "bookrush");
    assert.equal(identity.clientId, "bookrush-web");
    assert.equal(
      (await page.evaluate(() => globalThis.fixtureLogin)).redirectUri,
      base + "/admin/author",
    );
    assert.equal(await page.getByText("Overview", { exact: true }).count(), 0);
    outage = true;
    await page.reload();
    await page
      .getByText("Não foi possível carregar suas publicações.", {
        exact: false,
      })
      .waitFor();
    await page.getByRole("button", { name: "Salvar rascunho" }).waitFor();
    await page.getByLabel("Título do livro").fill("Meu livro na área de autor");
    await page.getByRole("button", { name: "Salvar rascunho" }).click();
    await page.getByLabel("Continuar rascunho").waitFor();
    assert.equal(books.length, 1);
    assert.ok(
      calls
        .filter((call) => call.path.includes("submissions"))
        .every((call) => call.authorization === "Bearer product-fixture"),
    );
    assert.ok(
      calls
        .filter((call) => call.path.endsWith("/review"))
        .every((call) => call.authorization === "Bearer editorial-fixture"),
    );
    if (process.env.PUBLISHER_SCREENSHOT_DIR)
      await page.screenshot({
        path: process.env.PUBLISHER_SCREENSHOT_DIR + "/author-desktop.png",
        fullPage: true,
      });
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.PUBLISHER_SCREENSHOT_DIR)
      await page.screenshot({
        path: process.env.PUBLISHER_SCREENSHOT_DIR + "/author-mobile.png",
        fullPage: true,
      });
    assert.equal(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.innerWidth,
      ),
      true,
    );
  } finally {
    await browser.close();
  }
});
