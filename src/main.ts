import "./styles.css";
import "./ui/workspace.css";
import "./ui/settings.css";
import { mountApp } from "./ui/app";
import { mountSettings } from "./ui/settings";
import { mountSunset } from "./ui/sunset";

mountSettings();
mountApp();
mountSunset();
