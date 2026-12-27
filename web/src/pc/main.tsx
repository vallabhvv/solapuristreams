import './web.css';
import { prepare } from './prepare';

// The Windows app's code looks at these while it loads, so it is loaded after them.
void prepare().then(() => import('./ui/main'));
