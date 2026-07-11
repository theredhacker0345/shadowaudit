import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    {
      type: 'category',
      label: 'Getting Started',
      items: [
        'intro',
        'installation',
        'quickstart',
        'configuration',
      ],
    },
    {
      type: 'category',
      label: 'Frameworks',
      items: [
        'frameworks/express',
        'frameworks/fastapi',
        'frameworks/django',
        'frameworks/flask',
      ],
    },
    {
      type: 'category',
      label: 'CI/CD Integration',
      items: [
        'ci-integration/github-actions',
        'ci-integration/gitlab-ci',
      ],
    },
    {
      type: 'category',
      label: 'Output Formats',
      items: [
        'output-formats/terminal',
        'output-formats/json',
        'output-formats/sarif',
      ],
    },
    'faq',
  ],
};

export default sidebars;
