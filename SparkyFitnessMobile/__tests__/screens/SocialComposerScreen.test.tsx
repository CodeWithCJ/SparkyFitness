import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { SocialPost } from '@workspace/shared';
import SocialComposerScreen from '../../src/screens/SocialComposerScreen';
import * as socialApi from '../../src/services/api/socialApi';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockHeader = jest.fn();
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: (config: unknown) => {
    mockHeader(config);
    return null;
  },
}));
jest.mock('../../src/services/api/socialApi', () => ({
  createSocialPost: jest.fn(),
  updateSocialPost: jest.fn(),
}));
jest.mock('../../src/hooks/useSocial', () => ({
  useSocialStatus: () => ({
    status: { is_child: false, profile: { default_audience: 'followers' } },
  }),
  useSocialPost: () => ({ data: undefined }),
  useSocialPeople: () => ({ data: undefined }),
  useSocialMutation: (
    run: () => Promise<unknown>,
    done: (result: unknown) => void
  ) => ({ isPending: false, mutate: () => void run().then(done) }),
}));
jest.mock('../../src/hooks/useAuthedImageSource', () => ({
  useAuthedImageSource: () => ({ getPhotoSource: () => null }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/components/social/AttachmentCard', () => () => null);
jest.mock('../../src/components/social/DiaryPicker', () => () => null);
jest.mock('../../src/components/social/SocialMarkdown', () => () => null);

const photo = (id: string, attachment_id: string | null) => ({
  id,
  attachment_id,
  url: '',
  thumbnail_url: '',
  width: 1,
  height: 1,
  alt_text: null,
});
const post = {
  id: 'post',
  body: 'first run',
  audience: 'public',
  place: { name: 'Park', latitude: null, longitude: null },
  edited_at: '2026-12-25T10:00:00.000Z',
  is_repost: false,
  original: null,
  photos: [photo('own', null), photo('of-card', 'card')],
  attachments: [{ id: 'card', snapshot: {} }],
} as unknown as SocialPost;

const navigation = { goBack: jest.fn() };
const open = (params?: object) =>
  render(
    <SocialComposerScreen
      {...({
        navigation,
        route: { key: 'k', name: 'SocialComposer', params },
      } as unknown as RootStackScreenProps<'SocialComposer'>)}
    />
  );
const header = () => mockHeader.mock.lastCall[0];

describe('SocialComposerScreen, editing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(socialApi.updateSocialPost).mockResolvedValue(post);
  });

  it('opens with everything the post has', async () => {
    await open({ editing: post });
    expect(header()).toMatchObject({
      title: 'Edit post',
      right: { label: 'Save', disabled: false },
    });
    expect(screen.getByTestId('social-composer-input').props.value).toBe(
      'first run'
    );
    expect(screen.getByTestId('social-composer-place').props.value).toBe(
      'Park'
    );
    expect(screen.getAllByLabelText('Remove photo')).toHaveLength(2);
    expect(screen.getAllByLabelText('Remove from post')).toHaveLength(1);
  });

  it('saves the changes to the same post, against the version it opened', async () => {
    await open({ editing: post });
    await act(() =>
      fireEvent.changeText(
        screen.getByTestId('social-composer-input'),
        'second run'
      )
    );
    await act(() => fireEvent.press(screen.getByLabelText('Remove from post')));
    // The card's own picture leaves with the card.
    expect(screen.getAllByLabelText('Remove photo')).toHaveLength(1);
    await act(() => fireEvent.press(screen.getByLabelText('Remove photo')));
    await act(() => header().right.onPress());

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(socialApi.updateSocialPost).toHaveBeenCalledWith(
      'post',
      {
        audience: 'public',
        body: 'second run',
        place: { name: 'Park' },
        attachments: [],
        photo_alt_texts: [],
        expected_edited_at: post.edited_at,
        remove_attachment_ids: ['card'],
        remove_photo_ids: ['own'],
      },
      []
    );
    expect(socialApi.createSocialPost).not.toHaveBeenCalled();
  });

  it('does not save a post emptied of everything', async () => {
    await open({ editing: { ...post, photos: [], attachments: [] } });
    await act(() =>
      fireEvent.changeText(screen.getByTestId('social-composer-input'), ' ')
    );
    expect(header().right.disabled).toBe(true);
  });
});
