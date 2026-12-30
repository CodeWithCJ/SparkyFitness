import { describe, expect, it } from 'vitest';
import { shareableMealImages } from '../services/mealShareImages.js';

const MEAL = '7b1d2f4e-0c4a-4f43-9a51-6f0b8e2d9c11';

describe('shareableMealImages', () => {
  it('keeps the meal’s own uploads and remote photos', () => {
    expect(
      shareableMealImages(
        [
          `/uploads/meals/${MEAL}/dish.jpg`,
          'https://images.example.com/dish.png',
          'http://images.example.com/old.png',
        ],
        MEAL
      )
    ).toEqual([
      `/uploads/meals/${MEAL}/dish.jpg`,
      'https://images.example.com/dish.png',
      'http://images.example.com/old.png',
    ]);
  });

  it('leaves out other folders, nested or dotted paths and bare names', () => {
    expect(
      shareableMealImages(
        [
          '/uploads/meals/another-meal/dish.jpg',
          `/uploads/foods/${MEAL}/dish.jpg`,
          `/uploads/meals/${MEAL}/nested/dish.jpg`,
          `/uploads/meals/${MEAL}/..`,
          `uploads/meals/${MEAL}/dish.jpg`,
          'dish.jpg',
          '',
          42,
          null,
        ],
        MEAL
      )
    ).toEqual([]);
  });

  it('hands over at most ten photos and tolerates a missing list', () => {
    const many = Array.from(
      { length: 12 },
      (_, i) => `/uploads/meals/${MEAL}/p${i}.jpg`
    );
    expect(shareableMealImages(many, MEAL)).toHaveLength(10);
    expect(shareableMealImages(null, MEAL)).toEqual([]);
    expect(shareableMealImages('not a list', MEAL)).toEqual([]);
  });
});
