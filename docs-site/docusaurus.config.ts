import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'shadowaudit — Shadow API Scanner',
  tagline: 'Find undocumented API routes before they reach production.',
  favicon: 'img/favicon.svg',

  // Set the production url of your site here
  url: 'https://theredhacker0345.gitlab.io',
  // Set the /<baseUrl>/ pathname under which your site is served
  baseUrl: '/shadowaudit/docs/',

  // GitLab Pages deployment config
  organizationName: 'theredhacker0345',
  projectName: 'shadowaudit',

  onBrokenLinks: 'throw',
  onBrokenMarkdownLinks: 'warn',
  trailingSlash: false,

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese.
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          editUrl:
            'https://gitlab.com/theredhacker0345/shadowaudit/edit/main/docs-site/',
        },
        blog: {
          showReadingTime: true,
          editUrl:
            'https://gitlab.com/theredhacker0345/shadowaudit/edit/main/docs-site/',
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    metadata: [
      { name: 'og:description', content: 'Static API security scanner — find undocumented API routes before they reach production.' },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: 'shadowaudit — Shadow API Scanner' },
      { name: 'twitter:description', content: 'Static API security scanner — find undocumented API routes before they reach production.' },
      { name: 'keywords', content: 'shadow API detection, undocumented API routes, API security scanner, shadow API scanner CLI, find undocumented endpoints, OpenAPI diff tool' },
    ],
    colorMode: {
      defaultMode: 'dark',
      disableSwitch: false,
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'shadowaudit',
      logo: {
        alt: 'shadowaudit logo',
        src: 'img/logo.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'docsSidebar',
          position: 'left',
          label: 'Docs',
        },
        { to: '/blog', label: 'Blog', position: 'left' },
        {
          href: 'https://gitlab.com/theredhacker0345/shadowaudit',
          label: 'GitHub',
          position: 'right',
        },
        {
          href: 'https://www.npmjs.com/package/shadowaudit',
          label: 'npm',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            { label: 'Introduction', to: '/docs/intro' },
            { label: 'Quick Start', to: '/docs/quickstart' },
            { label: 'Configuration', to: '/docs/configuration' },
          ],
        },
        {
          title: 'Frameworks',
          items: [
            { label: 'Express.js', to: '/docs/frameworks/express' },
            { label: 'FastAPI', to: '/docs/frameworks/fastapi' },
            { label: 'Django', to: '/docs/frameworks/django' },
          ],
        },
        {
          title: 'Community',
          items: [
            { label: 'GitHub', href: 'https://gitlab.com/theredhacker0345/shadowaudit' },
            { label: 'npm', href: 'https://www.npmjs.com/package/shadowaudit' },
            { label: 'Contributing', href: 'https://gitlab.com/theredhacker0345/shadowaudit/blob/main/CONTRIBUTING.md' },
          ],
        },
      ],
      copyright: `MIT Licensed · Free forever for open source · v0.7.0`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
