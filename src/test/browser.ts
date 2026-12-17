// Als allererster Import in einem Test: richtet die Browser-Umgebung ein, bevor App-Module sie beim Laden brauchen.
import { installBrowserEnv } from './env';

installBrowserEnv();
