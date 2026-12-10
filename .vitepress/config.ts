import { defineConfig } from 'vitepress'
import { nav, sidebar } from './navigation.ts'

const repository = 'https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password'

export default defineConfig({
  srcDir: 'docs',
  outDir: 'docs/.vitepress/dist',
  cacheDir: 'docs/.vitepress/cache',
  title: 'Confirm Action with Password',
  description: 'Step-up password confirmation for sensitive AdonisJS operations',
  base: '/oss-adonisjs-confirm-action-with-password/',
  cleanUrls: true,
  lastUpdated: true,
  rewrites: { 'README.md': 'index.md', 'reference/README.md': 'reference/index.md' },
  transformPageData(pageData) {
    if (pageData.relativePath.startsWith('reference/api/')) {
      pageData.frontmatter.editLink = false
    }
  },
  themeConfig: {
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: repository }],
    editLink: { pattern: `${repository}/edit/main/docs/:path` },
    nav,
    sidebar,
  },
})
