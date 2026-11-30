import type { ContextOverrides } from '../../../utils/test-utils';
import { required } from '../../../utils/assertions';
import { getMemberData, getSiteData } from '../../../../src/utils/fixtures-generator';
import { render } from '../../../utils/test-utils';
import FeedbackPage from '../../../../src/components/pages/feedback-page';

const setup = (overrides: ContextOverrides = {}) => {
  const { mockDoActionFn, ...utils } = render(<FeedbackPage />, {
    overrideContext: {
      ...overrides,
    },
  });
  return {
    mockDoActionFn,
    ...utils,
  };
};

describe('FeedbackPage', () => {
  const siteData = getSiteData();
  const posts = siteData.posts;
  const member = getMemberData();

  // we need the API to actually test the component, so the bulk of tests will be in the FeedbackFlow file
  test('renders', () => {
    // mock what the larger app would process and set
    const pageData = {
      uuid: member.uuid,
      key: 'key',
      postId: required(posts[0]).id,
      score: 1,
    };
    const { getByTestId } = setup({ pageData });

    const loaderIcon = getByTestId('loaderIcon');

    expect(loaderIcon).toBeInTheDocument();
  });
});
