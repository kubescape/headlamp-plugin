import { act, renderHook } from '@testing-library/react';
import {
  getItemFromSessionStorage,
  KubescapeSettings,
  setItemInSessionStorage,
  useSessionStorage,
} from './sessionStorage';

beforeEach(() => {
  window.sessionStorage.clear();
});

it.each([false, 0, ''])('persists and reads falsy value %j', value => {
  setItemInSessionStorage(KubescapeSettings.FailedControls, value);

  expect(getItemFromSessionStorage(KubescapeSettings.FailedControls)).toBe(value);
});

it.each([null, undefined])('removes the key when set to %s', value => {
  setItemInSessionStorage(KubescapeSettings.FailedControls, true);
  setItemInSessionStorage(KubescapeSettings.FailedControls, value);

  expect(getItemFromSessionStorage(KubescapeSettings.FailedControls)).toBeNull();
  expect(window.sessionStorage.getItem('kubescape.FailedControls')).toBeNull();
});

it('persists false across remounts when the default is true', () => {
  const first = renderHook(() =>
    useSessionStorage<boolean>(KubescapeSettings.FailedControls, true)
  );
  expect(first.result.current[0]).toBe(true);

  act(() => {
    first.result.current[1](false);
  });
  expect(first.result.current[0]).toBe(false);
  first.unmount();

  const second = renderHook(() =>
    useSessionStorage<boolean>(KubescapeSettings.FailedControls, true)
  );
  expect(second.result.current[0]).toBe(false);
});
