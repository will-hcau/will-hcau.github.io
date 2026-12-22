# Will Au

Personal blog built with Astro and the [Chapter theme](https://github.com/AndyWang505/astro-theme-chapter).

## Local development

Use Node.js 24 and pnpm 12.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Run `pnpm test` for tests and `pnpm build` to type-check and generate the static site in `dist/`. Use `pnpm preview` to preview the build.

## Content and configuration

- Articles live in `src/content/blog/`. Their filenames determine the existing `/posts/<slug>/` URLs.
- The introduction is in `src/content/about.md`.
- Site details, author information, categories and tags live in `src/config/site.ts`.
- Images and other original blog assets are in `public/assets/`.
- Legacy archive links are mapped in `src/config/legacy-redirects.json`.

The GitHub Actions workflow builds and deploys `dist/` to GitHub Pages. Configure the repository's Pages source to use GitHub Actions.

The Chapter theme license and original site notices are in `LICENSE`.
