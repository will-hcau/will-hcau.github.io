---
title: "Episode 27: Vulkan Depth Buffering"
date: 2026-12-22 18:00:00 +0900
categories: [Vulkan]
tags: [vulkan, depth-buffer, depth-testing, dynamic-rendering, c++]
description: "See how a depth image keeps overlapping surfaces in the right order, then build and use it in Vulkan with two rotating textured squares."
image:
  path: /assets/img/vulkan-depth-buffer-30fps.gif
  alt: Two textured squares rotate together while the nearer square stays in front where they overlap.
---

In [Episode 26]({% post_url 2026-12-21-learning-vulkan-texture-filtering-and-addressing %}), we explored how to sample a texture on a rotating rectangle. Our rectangle has been a single flat surface made from two triangles. We can move it through 3D space, but as soon as we put another surface behind it, a new question appears. **Which surface should we see where they overlap?**

The camera gives us a viewpoint. Some surfaces are closer to it than others. The GPU can draw triangles in the order we submit them, and for a simple scene we could arrange those draws from back to front. As scenes grow, keeping that order correct becomes harder. A **depth buffer** lets the GPU decide which opaque surface is visible at each screen position.

We'll follow the [Vulkan tutorial's depth buffering chapter](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html) using my [23_depth_buffer sample](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/23_depth_buffer). The sample draws two textured squares. The front one comes first in the index buffer, which makes the depth test easy to see in action.

## 1. What goes wrong without depth?

The sample's positions now have an X, Y and Z coordinate. Here are its vertices and indices from `main.cpp`.

{% raw %}
~~~cpp
inline static const std::array<TriangleVertex, 8> vertices = {{
    {{-0.5F, -0.5F, 0.0F}, {1.0F, 1.0F, 1.0F}, {0.0F, 1.0F}},
    {{0.5F, -0.5F, 0.0F}, {1.0F, 1.0F, 1.0F}, {1.0F, 1.0F}},
    {{0.5F, 0.5F, 0.0F}, {1.0F, 1.0F, 1.0F}, {1.0F, 0.0F}},
    {{-0.5F, 0.5F, 0.0F}, {1.0F, 1.0F, 1.0F}, {0.0F, 0.0F}},

    {{-0.15F, -0.5F, -0.5F}, {1.0F, 1.0F, 1.0F}, {0.0F, 1.0F}},
    {{0.85F, -0.5F, -0.5F}, {1.0F, 1.0F, 1.0F}, {1.0F, 1.0F}},
    {{0.85F, 0.5F, -0.5F}, {1.0F, 1.0F, 1.0F}, {1.0F, 0.0F}},
    {{-0.15F, 0.5F, -0.5F}, {1.0F, 1.0F, 1.0F}, {0.0F, 0.0F}}}};
inline static const std::array<uint16_t, 12> indices = {{
    0, 1, 2, 2, 3, 0,
    4, 5, 6, 6, 7, 4}};
~~~
{% endraw %}

Each `TriangleVertex` holds a position, RGB color and texture coordinates. The first four vertices make the square at model-space `z = 0`. The next four make a square at `z = -0.5`, shifted sideways so part of it remains visible. The camera is on the positive-Z side of the scene, so the first square is in front where they overlap.

The index buffer tells Vulkan which vertices form each triangle. The first six indices describe the front square, and the next six describe the rear square. Our draw uses a triangle list, so each group of three indices makes one triangle.

When a triangle covers a screen position, rasterization produces a **fragment** that may contribute to that position's final color. With depth testing disabled and blending off, a later fragment can replace the color already written there. The rear square can therefore paint over the front square.

![The front square is drawn first. The rear square then overwrites the overlap, as shown by the dashed outline of the original front square.]({{ '/assets/img/vulkan-depth-without-test.svg' | relative_url }}){: width="880" height="430" .w-100 }

The geometry still has its Z coordinates. The missing piece is a way to compare the new fragment with the surface already visible at that screen position.

## 2. Keep the closest depth at each position

A depth buffer is an image that stores a depth value for each screen sample. With our one-sample-per-pixel setup, think of it as one value per pixel. The color attachment stores the visible color, and the depth attachment records how close the winning surface is.

The GPU obtains depth from the projected geometry. In our setup, the projection and viewport map the visible depth range to **0 through 1**. Smaller values are closer. With perspective projection, those values are generally nonlinear in camera-space distance, so `0.5` does not mean halfway between the near and far planes.

At each covered position, the GPU compares the incoming fragment's depth with the stored depth. If the new value is smaller, the test passes. With depth writing enabled, the GPU stores the new depth and can write the fragment's color. If the test fails, the fragment contributes no color or depth there. Depending on the pipeline and shader, the GPU may perform the test before or after fragment shading.

![A ray from screen position P reaches the front cube and continues to the rear cube. The front depth of 0.32 passes, and the rear depth of 0.74 fails. A side view shows the camera and ray.]({{ '/assets/img/vulkan-depth-test-ray.svg' | relative_url }}){: width="880" height="650" .w-100 }

The camera looks through **P**, a screen position in front of the cubes. The ray reaches the front cube first and continues toward the rear cube, which is hidden along this ray. The dashed outline shows the hidden part of the rear face. Both surfaces project to the same screen position **P** in the camera view. The cubes use example depth values. At point **P**, the buffer starts at `1.00`. The front surface arrives with `0.32`, passes and stores it. The rear surface arrives with `0.74` and fails because `0.74 < 0.32` is false.

If the rear surface arrived first, it would store `0.74`. The front surface would then pass and replace it with `0.32`. Either order gives the same visible surface for these opaque, distinct depths. Transparent surfaces and surfaces with equal or nearly equal depths need additional care.

Our sample uses `glm::perspectiveRH_ZO` for the projection. The arguments are the vertical field of view in radians, the width-to-height aspect ratio, the near distance and the far distance. We pass `glm::radians(45.0F)`, the swapchain aspect ratio, `0.1F` and `10.0F`. The `ZO` variant selects the zero-to-one depth range expected by our Vulkan setup.

## 3. Create a depth image

The swapchain supplies color images for presentation. We create the depth image ourselves, at the same width and height as the swapchain. The sample wraps each depth image, its memory and its view in a `DepthBuffer` class.

### Choose a supported format

In `src/depthBuffer.cpp`, `findFormat` tries a 32-bit floating-point depth format first, then a 16-bit normalized depth format.

~~~cpp
vk::Format DepthBuffer::findFormat(const Device& device)
{
    for (const auto format : std::array{vk::Format::eD32Sfloat, vk::Format::eD16Unorm})
    {
        const auto features = device.physicalDevice().getFormatProperties(format).optimalTilingFeatures;
        if (features & vk::FormatFeatureFlagBits::eDepthStencilAttachment)
            return format;
    }
    throw std::runtime_error("no supported depth attachment format");
}
~~~

`physicalDevice()` gives us the selected GPU. `getFormatProperties(format)` asks it about the candidate format. We inspect `optimalTilingFeatures` because we'll create an optimally tiled image, and the bitwise check asks whether it can be used as a depth/stencil attachment.

Both candidates contain depth only. The first supported format wins. If neither supports the requested use, the sample reports an error.

### Create the image and bind memory

The constructor receives the device and the swapchain extent. It builds this image description and creates the image.

~~~cpp
const vk::ImageCreateInfo imageInfo{
    .imageType = vk::ImageType::e2D,
    .format = _format,
    .extent = {extent.width, extent.height, 1},
    .mipLevels = 1,
    .arrayLayers = 1,
    .samples = vk::SampleCountFlagBits::e1,
    .tiling = vk::ImageTiling::eOptimal,
    .usage = vk::ImageUsageFlagBits::eDepthStencilAttachment,
    .sharingMode = vk::SharingMode::eExclusive,
    .initialLayout = vk::ImageLayout::eUndefined};
_image = vk::raii::Image(device.logicalDevice(), imageInfo);
~~~

`vk::raii::Image` takes the logical device and the creation information. The fields describe the image we need.

- `imageType` selects a 2D image. `extent` supplies width, height and a depth of 1 for a 2D image.
- `format` is the supported depth format selected above. `mipLevels` and `arrayLayers` are both 1 because we need one level and one layer.
- `samples` selects one sample per pixel. The graphics pipeline uses the same sample count.
- `eOptimal` lets the GPU choose the internal arrangement. `eDepthStencilAttachment` permits attachment use even when the format contains only depth.
- `eExclusive` uses exclusive queue-family ownership. The sample uses its graphics queue for this image.
- `eUndefined` means the initial contents need not be preserved. We'll clear the image before testing fragments.

Creating the image handle is only part of the allocation. The sample asks how much memory the image needs, finds a compatible device-local memory type and binds the allocation.

~~~cpp
const auto requirements = _image.getMemoryRequirements();
const auto properties = device.physicalDevice().getMemoryProperties();
uint32_t memoryType = 0;
for (; memoryType < properties.memoryTypeCount; ++memoryType)
    if ((requirements.memoryTypeBits & (1u << memoryType)) &&
        (properties.memoryTypes[memoryType].propertyFlags & vk::MemoryPropertyFlagBits::eDeviceLocal))
        break;
if (memoryType == properties.memoryTypeCount)
    throw std::runtime_error("no device-local memory for depth attachment");

_memory = vk::raii::DeviceMemory(device.logicalDevice(), vk::MemoryAllocateInfo{
    .allocationSize = requirements.size, .memoryTypeIndex = memoryType});
_image.bindMemory(*_memory, 0);
~~~

`getMemoryRequirements()` returns the allocation size and a bit mask of compatible memory types. `getMemoryProperties()` gives us the device's memory types and their flags. For each index, the first test checks its bit in `memoryTypeBits` and the second checks for `eDeviceLocal`.

The `DeviceMemory` constructor takes the logical device and an allocation description containing the required byte count and chosen type index. `bindMemory` takes the allocation handle and a byte offset. We bind at offset `0` because this allocation belongs to this image.

### Make a depth view

Dynamic rendering takes an image view for each attachment. The view identifies the image and the part of it we want to use.

~~~cpp
_view = vk::raii::ImageView(device.logicalDevice(), vk::ImageViewCreateInfo{
    .image = *_image,
    .viewType = vk::ImageViewType::e2D,
    .format = _format,
    .subresourceRange = {.aspectMask = vk::ImageAspectFlagBits::eDepth, .levelCount = 1, .layerCount = 1}});
~~~

The constructor takes the device and a view description. `image` is the underlying image handle, `viewType` matches its 2D shape, and `format` matches the depth image. `subresourceRange` selects the depth aspect, one mip level and one layer. The omitted base mip and layer indices default to zero.

## 4. Prepare the image before rendering

A Vulkan image must be in a layout appropriate for its next use. Before rendering, `DepthBuffer::prepare` records an image barrier that makes the image ready for depth attachment reads and writes.

~~~cpp
void DepthBuffer::prepare(const vk::raii::CommandBuffer& commandBuffer) const
{
    const auto tests = vk::PipelineStageFlagBits2::eEarlyFragmentTests |
                       vk::PipelineStageFlagBits2::eLateFragmentTests;
    const vk::ImageMemoryBarrier2 barrier{
        .srcStageMask = tests,
        .srcAccessMask = vk::AccessFlagBits2::eDepthStencilAttachmentWrite,
        .dstStageMask = tests,
        .dstAccessMask = vk::AccessFlagBits2::eDepthStencilAttachmentRead |
                         vk::AccessFlagBits2::eDepthStencilAttachmentWrite,
        .oldLayout = vk::ImageLayout::eUndefined,
        .newLayout = vk::ImageLayout::eDepthAttachmentOptimal,
        .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
        .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
        .image = *_image,
        .subresourceRange = {.aspectMask = vk::ImageAspectFlagBits::eDepth, .levelCount = 1, .layerCount = 1}};
    commandBuffer.pipelineBarrier2(vk::DependencyInfo{.imageMemoryBarrierCount = 1, .pImageMemoryBarriers = &barrier});
}
~~~

### Why do the source and destination use the same stages?

Both uses of the image are depth attachment operations. Vulkan describes those operations with the same stage names each time. The source and destination refer to **different uses of the image on either side of the barrier**.

One rendering instance can process many fragments. Depth tests can happen before fragment shading in the **early fragment tests** stage or after shading in the **late fragment tests** stage. Depth attachment load operations also belong to early tests, and store operations belong to late tests. The sample includes both stages so the barrier covers the relevant depth operations.

![Four fragment paths overlap in one rendering instance. Some depth tests run early, some late, and one fragment is rejected early.]({{ '/assets/img/vulkan-depth-fragment-timeline.svg' | relative_url }}){: width="880" height="440" .w-100 }

The timeline is illustrative. Fragment B is rejected early, while C reaches a late test. The GPU can have work from many fragments in flight, so depth tests can happen repeatedly throughout one rendering instance. The masks identify stages of earlier and later commands in the queue's submission order. They do not identify a single instant in the pipeline.

In our code, `srcStageMask = tests` and `dstStageMask = tests` name the same two stages. The source access mask selects **earlier depth attachment writes**. The destination access mask selects the **upcoming depth attachment reads and writes**. The fragment shader samples the texture and outputs color in this sample. Depth attachment accesses happen in the depth test stages.

The barrier orders earlier writes with respect to the layout transition and the next use of the image. For example, the previous use may have written a depth value of `0.32`. The next rendering clears the image to `1.00` before testing new fragments. The old value can be discarded, but the previous writes and the new clear still need to be ordered.

If the next use sampled the depth image in a shader, the destination stage and access mask would describe that shader read instead. The right masks depend on how the image is used on each side of the barrier.

The [Vulkan synchronization examples](https://docs.vulkan.org/guide/latest/synchronization_examples.html#_first_render_pass_writes_to_a_depth_attachment_second_render_pass_re_uses_the_same_depth_attachment) show the same write-after-write dependency when a depth attachment is reused.

The old layout is `eUndefined` because we discard the previous contents and clear them again. The new layout is `eDepthAttachmentOptimal`. Discarding contents still requires us to account for earlier writes when we reuse the image. The sample also waits on the frame slot's fence before reusing that slot.

The two queue-family indices are ignored because this barrier does not transfer ownership. `image` and `subresourceRange` identify the depth image and its depth aspect. `pipelineBarrier2` takes a dependency description. Here it contains one image barrier, passed by pointer. The sample enables the Vulkan 1.3 synchronization and dynamic rendering features during device creation.

**Portability note.** The sample uses `eDepthAttachmentOptimal`. Vulkan's [separate depth/stencil layouts feature](https://docs.vulkan.org/refpages/latest/refpages/source/VkPhysicalDeviceSeparateDepthStencilLayoutsFeatures.html) controls use of this layout. The sample's device feature chain currently omits `separateDepthStencilLayouts`. To use this layout portably, query and enable that feature through `vk::PhysicalDeviceVulkan12Features` during device creation. Another option for these depth-only images is to use `eDepthStencilAttachmentOptimal` consistently in the barrier and rendering attachment.

## 5. Tell the pipeline how to test depth

An image alone cannot choose which fragment wins. In `src/graphicsPipeline.cpp`, we enable testing and writing in the pipeline's depth/stencil state.

~~~cpp
const vk::PipelineDepthStencilStateCreateInfo depthStencil{
    .depthTestEnable = vk::True,
    .depthWriteEnable = vk::True,
    .depthCompareOp = vk::CompareOp::eLess,
    .depthBoundsTestEnable = vk::False,
    .stencilTestEnable = vk::False};
~~~

- `depthTestEnable` turns on the comparison.
- `depthWriteEnable` lets passing fragments update the stored depth.
- `depthCompareOp = eLess` passes when the incoming depth is strictly smaller than the stored value.
- `depthBoundsTestEnable` and `stencilTestEnable` leave the optional bounds and stencil tests disabled.

Our pipeline uses dynamic rendering. At creation time, we also tell it the formats of the attachments it will receive.

~~~cpp
const auto swapchainFormat = swapchain.imageFormat();
const vk::PipelineRenderingCreateInfo rendering{
    .colorAttachmentCount = 1,
    .pColorAttachmentFormats = &swapchainFormat,
    .depthAttachmentFormat = depthFormat};
~~~

`imageFormat()` returns the swapchain color format. The count and pointer describe one color attachment format. `depthAttachmentFormat` is the format chosen for the depth image.

The sample connects these settings through a structure chain when it creates the pipeline. Here is the relevant part of the existing creation code, with the other pipeline state pointers shown for context.

~~~cpp
vk::StructureChain<vk::GraphicsPipelineCreateInfo, vk::PipelineRenderingCreateInfo> info{
    {.stageCount = 2,
     .pStages = stages,
     .pVertexInputState = &vertexInput,
     .pInputAssemblyState = &inputAssembly,
     .pViewportState = &viewportState,
     .pRasterizationState = &rasterizer,
     .pMultisampleState = &multisampling,
     .pDepthStencilState = &depthStencil,
     .pColorBlendState = &colorBlending,
     .pDynamicState = &dynamicState,
     .layout = *_pipelineLayout},
    rendering};
_pipeline = vk::raii::Pipeline(
    _device.logicalDevice(), nullptr, info.get<vk::GraphicsPipelineCreateInfo>());
~~~

The first structure describes the graphics pipeline. `pDepthStencilState` points to the state above. The second structure supplies the dynamic-rendering formats through the `pNext` chain. The other pointers refer to the sample's shader stages and existing vertex, rasterization, color and dynamic state settings.

The pipeline constructor takes the logical device, an optional pipeline cache and the graphics creation information. We pass `nullptr` for the cache. `info.get` retrieves the graphics structure with its chain attached.

## 6. Clear and attach depth for each frame

In `src/commandBuffer.cpp`, the sample calls `depthBuffer.prepare(commandBuffer)` before beginning rendering. It then supplies the depth view and clear value alongside the color attachment.

~~~cpp
vk::ClearValue clearDepth;
clearDepth.depthStencil = vk::ClearDepthStencilValue{1.0F, 0};
const vk::RenderingAttachmentInfo depthAttachment{
    .imageView = *depthBuffer.view(),
    .imageLayout = vk::ImageLayout::eDepthAttachmentOptimal,
    .loadOp = vk::AttachmentLoadOp::eClear,
    .storeOp = vk::AttachmentStoreOp::eDontCare,
    .clearValue = clearDepth};

const vk::RenderingInfo renderingInfo{
    .renderArea = {.offset = {0, 0}, .extent = swapchain.extent()},
    .layerCount = 1,
    .colorAttachmentCount = 1,
    .pColorAttachments = &colorAttachment,
    .pDepthAttachment = &depthAttachment};

commandBuffer.beginRendering(renderingInfo);
~~~

`ClearDepthStencilValue` takes the depth value and a stencil value. We use `1.0F` for the far end of the range and `0` for the unused stencil value. A fragment with depth below 1 can pass the first comparison.

The attachment description points to the depth view and declares the same layout as the barrier. `eClear` fills the rendering area with `clearDepth` at the start. `eDontCare` permits the contents to be discarded after rendering, since the sample clears them again before the next use. Depth testing and writing still work throughout this rendering instance.

`RenderingInfo` gives `beginRendering` the render area, one layer and the color and depth attachment pointers. The area matches the swapchain extent. The color attachment is set up earlier in the same function.

After binding the pipeline and buffers, the sample records the indexed draw.

~~~cpp
commandBuffer.drawIndexed(indexBuffer.indexCount(), 1, 0, 0, 0);
commandBuffer.endRendering();
~~~

The arguments to `drawIndexed` are the index count, instance count, first index, vertex offset and first instance. Here that means 12 indices, one instance, starting at index 0, with no vertex offset and instance 0. `endRendering` closes the rendering instance.

The front square is still first in the index array. The depth test now prevents the rear square's overlapping fragments from replacing it.

### Why are there two depth images?

The sample allows two frames in flight. In `main.cpp`, it creates one depth buffer per frame slot, each with the current swapchain extent.

~~~cpp
void createDepthBuffers()
{
    for (auto& depth : _depthBuffers)
        depth = std::make_unique<DepthBuffer>(*_device, _swapchain->extent());
}
~~~

The `DepthBuffer` constructor receives the device and extent. On each frame, the command recorder receives `*_depthBuffers[_currentFrame]`. The frame fence protects that slot while the GPU is using it.

When the window resizes, the sample waits for the device to finish, releases the old depth buffers and recreates them after rebuilding the swapchain. The new images match the new framebuffer dimensions.

## 7. See the result

The GIF below was captured from the running sample and plays at 30 frames per second. The two squares rotate together while the camera stays fixed. Follow their overlapping edges as they move. The front square stays visible wherever it covers the rear square. The sculpture photograph comes from the [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html), as in the earlier texture sample.

![Recording of sample 23: two textured squares rotate together, with the front square correctly covering the rear square in their overlap.]({{ '/assets/img/vulkan-depth-buffer-30fps.gif' | relative_url }}){: width="800" height="600" .w-100 }

We now have the pieces needed to make opaque 3D geometry look right as surfaces overlap. The depth image stores the winning depth, the pipeline compares incoming values, and the rendering attachment clears the image for each frame. The same process works when we move from two squares to the many triangles of a 3D mesh.

The [full sample](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/23_depth_buffer) contains the complete setup. The [Vulkan depth guide](https://docs.vulkan.org/guide/latest/depth.html) covers the depth attachment and its synchronization in more detail. The [WaspDev explanation of Z-buffers](https://waspdev.com/articles/2025-05-09/the-power-of-z-buffer) also gives a useful view of the comparison from a software-rendering perspective.
