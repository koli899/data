export const THEME_KEY = "quarry-theme";

/**
 * Runs before first paint so the page never flashes the wrong theme. Keep this out
 * of client modules: the server would receive a reference instead of the text.
 */
export const themeScript = `try{var t=localStorage.getItem("${THEME_KEY}");document.documentElement.classList.toggle("dark",t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches))}catch(e){}`;
