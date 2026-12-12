import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Dimensiones y subrecetas (docs/specs/27-dimensiones-subrecetas.md):
 * - `recipes.subrecipes`: árbol de subrecetas; las recetas existentes quedan con
 *   `[]` y no cambian.
 * - `recipe_templates.layouts` sustituye a `layout` (una disposición por
 *   dimensión): la existente pasa a ser la de la dimensión 1.
 * - `recipe_templates.dimensions`: nombre y variable de título de cada dimensión repetida.
 * Las configuraciones de variable guardadas sin `dimension` se leen en la dimensión 1.
 */
export class AddRecipeDimensions1794787200000 implements MigrationInterface {
  name = 'AddRecipeDimensions1794787200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "recipes" ADD "subrecipes" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "recipe_templates" ADD "dimensions" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
    await queryRunner.query(`ALTER TABLE "recipe_templates" ADD "layouts" jsonb`);
    await queryRunner.query(`
      UPDATE "recipe_templates"
      SET "layouts" = jsonb_build_array(jsonb_build_object('dimension', 1, 'rows', "layout"->'rows'))
    `);
    await queryRunner.query(`ALTER TABLE "recipe_templates" ALTER COLUMN "layouts" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "recipe_templates" DROP COLUMN "layout"`);
  }

  /** Vuelve a una sola disposición (la de la dimensión 1); se pierden las subrecetas. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "recipe_templates" ADD "layout" jsonb`);
    await queryRunner.query(`
      UPDATE "recipe_templates"
      SET "layout" = jsonb_build_object('rows', COALESCE(
        (SELECT element->'rows' FROM jsonb_array_elements("layouts") AS element
         WHERE (element->>'dimension')::int = 1),
        '[]'::jsonb))
    `);
    await queryRunner.query(`ALTER TABLE "recipe_templates" ALTER COLUMN "layout" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "recipe_templates" DROP COLUMN "layouts"`);
    await queryRunner.query(`ALTER TABLE "recipe_templates" DROP COLUMN "dimensions"`);
    await queryRunner.query(`ALTER TABLE "recipes" DROP COLUMN "subrecipes"`);
  }
}
