/**
 * Registers Material Web 2.0 components used by Quip.
 * Source: https://material-web.dev/about/quick-start/
 * Labs card: https://github.com/material-components/material-web/tree/main/labs/card
 */
import "@material/web/all.js";
import "@material/web/labs/card/filled-card.js";
import { styles as typescaleStyles } from "@material/web/typography/md-typescale-styles.js";

document.adoptedStyleSheets.push(typescaleStyles.styleSheet);
