import { fireEvent, screen, waitFor } from '@testing-library/react';
import { importFitFiles } from '@/api/Exercises/exerciseService';
import { renderWithClient } from '@/tests/test-utils';
import ExerciseImportFit from '@/pages/Exercises/ExerciseImportFit';

jest.mock('@/api/Exercises/exerciseService', () => ({
  importFitFiles: jest.fn(),
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockImport = importFitFiles as jest.MockedFunction<typeof importFitFiles>;

const run = new File(['<gpx/>'], 'run.gpx');
const ride = new File(['<x/>'], 'ride.tcx');

describe('ExerciseImportFit', () => {
  it('names the workout a skipped file matches and imports that file anyway', async () => {
    mockImport
      .mockResolvedValueOnce({
        message: '',
        created: 1,
        updated: 0,
        skipped: 1,
        failed: 0,
        results: [
          { fileName: 'run.gpx', status: 'created' },
          {
            fileName: 'ride.tcx',
            status: 'skipped',
            duplicateOf: {
              exerciseEntryId: 'e1',
              name: 'Evening Ride',
              entryDate: '2026-12-20',
              source: 'garmin',
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        message: '',
        created: 0,
        updated: 0,
        skipped: 0,
        failed: 1,
        results: [
          { fileName: 'ride.tcx', status: 'failed', reason: 'Database busy' },
        ],
      })
      .mockResolvedValueOnce({
        message: '',
        created: 1,
        updated: 0,
        skipped: 0,
        failed: 0,
        results: [{ fileName: 'ride.tcx', status: 'created' }],
      });

    const { container } = renderWithClient(
      <ExerciseImportFit onDirtyChange={jest.fn()} />
    );
    const input = container.querySelector('input[type="file"]')!;
    expect(input.getAttribute('accept')).toBe('.fit,.gpx,.tcx');
    fireEvent.change(input, { target: { files: [run, ride] } });
    fireEvent.click(screen.getByRole('button', { name: /import/i }));

    expect(await screen.findByText('Skipped')).toBeTruthy();
    expect(screen.getByText(/Evening Ride.*2026-12-20/)).toBeTruthy();
    expect(mockImport.mock.calls[0]![0]).toEqual({ files: [run, ride] });

    // A failed try says why and can be repeated.
    fireEvent.click(screen.getByRole('button', { name: 'Import anyway' }));
    expect(await screen.findByText('Database busy')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import anyway' }));
    await waitFor(() => expect(screen.queryByText('Database busy')).toBeNull());
    expect(mockImport.mock.calls[2]![0]).toEqual({
      files: [ride],
      allowDuplicates: true,
    });
    expect(screen.getAllByText('Imported')).toHaveLength(2);
  });
});
