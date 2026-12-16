import { addSetting } from '../../utils';

export default addSetting({
  key: 'require_two_factor',
  value: 'false',
  type: 'boolean',
  group: 'security',
});
