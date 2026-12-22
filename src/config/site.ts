// Site configuration: edit this file to make the theme yours.
export const SITE_CONFIG = {
  title: 'Will Au',
  description: 'A personal space for notes, ideas, experiments, and things I learn along the way.',
  author: 'Will AU',
  url: 'https://will-hcau.github.io',
  /**
   * IANA time zone for post dates, e.g. 'America/New_York' or 'Asia/Taipei'. Leave undefined to use
   * the build machine's time zone. Set it if your local and deploy machines differ, so dates do not
   * shift by a day.
   */
  timeZone: 'Asia/Tokyo' as string | undefined,
} as const;

// Default images (files in public/)
export const IMAGES = {
  /** Fallback social card for pages without a cover image. */
  defaultBlog: '/assets/img/hello-world-engineer-cover.png',
  defaultAvatar: '/assets/img/avatar.png',
} as const;

// Legacy exports for backward compatibility
export const SITE_TITLE = SITE_CONFIG.title;
export const SITE_DESCRIPTION = SITE_CONFIG.description;
export const DEFAULT_BLOG_IMAGE = IMAGES.defaultBlog;
export const DEFAULT_AVATAR = IMAGES.defaultAvatar;

// Author block. Leave a link empty ('') to hide it.
export const AUTHOR = {
  name: 'Will AU',
  role: 'Software Engineer · Tokyo',
  bio: 'Notes, ideas, experiments, and things I learn along the way.',
  avatar: IMAGES.defaultAvatar,
  links: {
    github: 'https://github.com/will-hcau',
    x: '',
    email: 'mailto:will.hcau@gmail.com',
    rss: '/rss.xml',
  },
} as const;

// Site footer.
export const FOOTER: {
  /** Name after the ©. */
  owner: string;
  /** First year of the site, shown as "2021–2026". Leave undefined to show only the current year. */
  startYear?: number;
  /** License for your posts, shown on the right. Set to null to hide it. */
  license: { name: string; url: string } | null;
  /** Show "Built with Astro & Chapter". */
  showCredit: boolean;
} = {
  owner: SITE_CONFIG.author,
  startYear: 2021,
  license: null,
  showCredit: true,
};

/**
 * Archive overview: posts grouped into themes for the yearly chart. Each theme matches one of
 * the five post categories, so every post lands in exactly the theme named after its category
 * (posts outside these categories would be counted under "Other"; the tags test forbids them).
 * Order is also the chart's colour slot order (keep it; it is part of the colour-blind safety).
 */
export const ARCHIVE_THEMES: readonly { name: string; tags?: readonly string[]; categories?: readonly string[] }[] = [
  { name: "Blog", categories: ["Blog"] },
  { name: "Machine Learning", categories: ["Machine Learning"] },
  { name: "Software Engineering", categories: ["Software Engineering"] },
  { name: "Vulkan", categories: ["Vulkan"] },
];
export const SITE_SERIES: readonly string[] = ['vulkan'];
export const ALLOWED_TAGS = {
  tech: [],
  topic: ["3d", "abi", "ai", "anisotropic-filtering", "backward-compatibility", "c++", "c-language", "clang", "command-buffers", "coordinate-spaces", "cpp", "depth-buffer", "depth-testing", "descriptors", "double-q-learning", "dynamic-rendering", "filtering", "flappy-bird", "gcc", "glfw", "glibc", "gpu", "graphics", "hello", "image-views", "images", "index-buffer", "introduction", "learning-notes", "linux", "machine-learning", "memory", "msvc", "reinforcement-learning", "rendering", "samplers", "shaders", "shared-libraries", "slang", "spir-v", "sqlite", "staging-buffer", "swapchain", "synchronization", "textures", "uniform-buffers", "validation", "vertex-buffer", "vertex-input", "vulkan", "window", "windows"],
} as const;
