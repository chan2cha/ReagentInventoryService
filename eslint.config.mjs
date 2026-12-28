import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  {
    ignores: ["public/**", "dist/**", "data/qa/**"]
  },
  ...nextVitals
];

export default eslintConfig;
