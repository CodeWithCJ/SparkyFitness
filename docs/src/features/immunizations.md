# Immunizations

Your vaccine records, and what is due next.

![The Immunizations page](/screenshots/immunizations/immunizations.png)

**Import from a record** takes a PDF or picture of a vaccination record and reads it. **From C-CDA (XML / zip)** takes a clinical document from a clinic. **Add immunization** logs one by hand.

## Add one

1. Open **Immunizations** from the top bar.
2. Press **Add immunization**.
3. Fill in **Vaccine** and **Date given**. The other fields are optional.
4. Press **Save**. The record joins the list with its due badge.

If **Save** stays grey, **Vaccine** or **Date given** is empty. A date in the future is refused with a message under the field.

| Field | Notes |
| --- | --- |
| Vaccine | Required |
| Date given | Required. A future date is refused |
| Next due | Optional. It drives the due badge |
| Dose number | 1 to 20 |
| Lot number | From the vial label |
| Given by | Clinic or person |
| Site | Where the injection went |
| Vaccine code | Optional, for a standard code set |
| Notes | Free text |

**Save** writes the record. **Edit** on a row opens the same form, and the bin deletes the record after a confirmation.

## The list

Each row shows the vaccine and the dose number, the date it was given, who gave it and the next due date. A row past its due date carries a red **Overdue** badge; one that is close carries **Due soon**. With no records the page says **No immunizations yet** and offers the same three buttons.

## Importing

**Import from a record** reads digital and scanned PDFs, and photos. A scanned PDF can have up to 20 scanned pages with about 11 MB of page images once drawn, and it needs an AI service that can read images. The pages go to the service you chose for images. If the pages cannot be drawn, or the service is not set up for images or turns them down, and the PDF has enough text of its own, only that text is read and the review says so. While the server is busy drawing other PDFs, one with images shows an error to try again in a minute, and one without is read from its text, as above. Check then that no vaccine is missing. Without enough text, the import shows an error instead. Handwriting is harder to read than print: a stronger AI model gets more dates right.

Both import dialogs show what they read before anything is saved, and nothing is saved until you confirm; the file is not kept. **Import from a record** lists every row. The C-CDA import shows the first 10 immunizations and the count, then imports the whole list, leaving out shots already recorded and dates in the future. It also reads vital signs and lab results: their switches start on when the file has any, so turn them off to import only the vaccines.

In **Import from a record** you can correct the vaccine name and the date of each row. These rows start unchecked, with the reason below them:

| Reason | What to do |
| --- | --- |
| Already recorded | Leave it unchecked |
| No date could be read | Enter the date, then check the row |
| Hard to read | Compare the name and date with your record, then check the row |
| Out of order | The date does not fit the rows around it. Compare it, then check the row |

**Settings → Features → Immunizations** hides the tab while it is off. Your records stay.

Next step: [Check-In](/features/check-in) to carry on from here.
