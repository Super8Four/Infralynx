# Tags on inventory forms

On a create or edit form that supports tags, enter a name or slug in **Tags**. Search runs as you type. Press Enter or select **Search** to search immediately. Search with the field empty to browse. Use **More results** to continue through matching records.

Select an existing tag to add it to the object draft. Use the × on a selected tag to remove it from that draft. Removing it leaves the tag available to other objects. Save the object to apply the selection.

## Creating a missing tag

1. Search for the full tag name. If the results span multiple pages, finish browsing them to check for an existing match.
2. Choose **Create “…”** and review the name and proposed slug. Edit the slug if needed. The field accepts up to 100 ASCII letters, digits, hyphens or underscores.
3. Choose **Create and select tag** to save the tag immediately in the active inventory. **Cancel** or Escape returns to the draft without creating it.
4. Save the object to assign the new tag. Canceling the object or receiving a validation error after creating the tag leaves the tag in the inventory.

The object and tag are separate writes. Both use the branch selected in the current tab. A failed tag request keeps your form values and current selection. After a connection error, search again to check whether the server created the tag before retrying.

## Compatibility and validation

The picker follows the optional multiple-selection behavior in upstream `netbox/forms/mixins.py` (`TagsMixin`). Suggestions include unrestricted tags and tags whose `object_types` contain the current model, such as `dcim.site`. Existing assignments remain visible when editing. A restricted exact match blocks creation of a duplicate in the picker.

As in upstream `netbox/api/serializers/features.py` (`TaggableModelSerializer`), omitting `tags` leaves an existing selection untouched and explicitly sending `[]` clears it. The form submits a single array of unique numeric tag IDs. It omits empty selections on new records and unchanged selections on edits. Search text and the review slug never enter the object payload.

The inline editor uses the Infralynx slug pattern and server defaults for tag color, weight and scope. For other attributes, open the tag's own edit form. The picker filters suggestions in the browser. API clients must check type applicability separately.
