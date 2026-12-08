import KoenigCardWrapper from '../components/KoenigCardWrapper';
import ProductCardIcon from '../assets/icons/kg-card-type-product.svg?react';
import {$isCardFieldEmpty} from '../utils/card-fields';
import {ProductNode as BaseProductNode} from '@tryghost/kg-default-nodes';
import {CARD_FIELDS} from '@tryghost/kg-card-fields';
import {ProductNodeComponent} from './ProductNodeComponent';
import {createCommand} from 'lexical';
import {withCardFields} from '../utils/withCardFields';

// re-export here, so we don't need to import from multiple places throughout the app
export const INSERT_PRODUCT_COMMAND = createCommand();
export class ProductNode extends withCardFields(BaseProductNode, {
    productTitle: {...CARD_FIELDS.product.productTitle, enter: {focusField: 'productDescription'}},
    productDescription: CARD_FIELDS.product.productDescription
}) {
    static kgMenu = [{
        label: 'Product',
        desc: 'Add a product recommendation',
        Icon: ProductCardIcon,
        insertCommand: INSERT_PRODUCT_COMMAND,
        matches: ['product'],
        priority: 16,
        shortcut: '/product'
    }];

    getIcon() {
        return ProductCardIcon;
    }

    decorate() {
        return (
            <KoenigCardWrapper nodeKey={this.getKey()}>
                <ProductNodeComponent
                    buttonText={this.productButton}
                    buttonUrl={this.productUrl}
                    imgAlt={this.productImageAlt}
                    imgHeight={this.productImageHeight}
                    imgSrc={this.productImageSrc}
                    imgWidth={this.productImageWidth}
                    isButtonEnabled={this.productButtonEnabled}
                    isRatingEnabled={this.productRatingEnabled}
                    nodeKey={this.getKey()}
                    starRating={this.productStarRating}
                />
            </KoenigCardWrapper>
        );
    }

    // a product card with nothing in it is removed when it is deselected
    isEmpty() {
        const isTitleEmpty = $isCardFieldEmpty(this, 'productTitle');
        const isDescriptionEmpty = $isCardFieldEmpty(this, 'productDescription');
        const isButtonFilled = this.productButtonEnabled && this.productUrl && this.productButton;

        return isTitleEmpty && isDescriptionEmpty && !isButtonFilled && !this.productImageSrc && !this.productRatingEnabled;
    }
}

export const $createProductNode = (dataset) => {
    return new ProductNode(dataset);
};

export function $isProductNode(node) {
    return node instanceof ProductNode;
}
