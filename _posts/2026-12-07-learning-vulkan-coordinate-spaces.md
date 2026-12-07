---
title: "Episode 22: From 3D to the Screen — Model, View, and Projection"
date: 2026-12-07 00:00:00 +0900
categories: [Vulkan]
tags: [vulkan, 3d, coordinate-spaces, shaders]
description: "Follow one corner from a 3D model to the screen, with the numbers and diagrams behind every step."
math: true
image:
  path: /assets/img/vulkan-coordinate-spaces-view.svg
  alt: The gold corner measured along the camera axes in view space
---

I was following the [Vulkan tutorial on uniform buffers](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) when three matrices turned up in the vertex shader: `model`, `view`, and `proj`. The tutorial explains how to send them to the GPU. I wanted to work through what they do first.

We'll follow **one corner of a square** from the original model to the screen. Look for the gold dot in the diagrams: it marks the same corner at each step.

## From 2D to 3D: Add one direction

![A flat XY grid beside a tilted view of the same grid with a Z arrow]({{ '/assets/img/vulkan-coordinate-spaces-axes.svg' | relative_url }}?v=5){: width="720" height="310" .w-100 }

On graph paper, **X** and **Y** tell you how far to move from the starting point, or **origin**. **Z** measures how far off the paper you go. It looks diagonal in the drawing only because we're showing three directions on a flat screen.

A **coordinate space** is a choice of origin, directions, and units. Saying “one unit right” is useful only if we agree what “right” is and where to start. That's why the same corner can have several sets of coordinates.

## 1. Local space: Describe the shape once

How do we describe a shape without deciding where it goes? We measure its corners from its own center. That lets two copies reuse the same four vertices even if one moves and the other spins. Moving a copy changes its model matrix, not the saved shape.

![A tilted square on its local XY plane, with the gold corner at (1, 1, 0)]({{ '/assets/img/vulkan-coordinate-spaces-local.svg' | relative_url }}?v=5){: width="720" height="310" .w-100 }

**In:** The square's dimensions and its own axes → **Out:** The local corner **(1, 1, 0)**.

Our square is two units wide and two units tall, with its center at the origin. The gold corner is one unit right, one up, and zero off the XY plane. Each corner is a **vertex**.

## 2. World space: Give the scene one shared map

How do we put multiple objects into one scene when each has its own coordinates? Suppose the square and the box both have a local center of **(0, 0, 0)**. That doesn't mean they're in the same place: each zero refers to a different origin. Give each object its own model matrix. If the square's center becomes **(3, 0, 0)** in world space and the box's center becomes **(5, 0, 0)**, we can now say the box's center is two units to the right of the square's. The camera can be placed on that same map.

![The square and box are placed at X equals 3 and X equals 5 on the same world grid]({{ '/assets/img/vulkan-coordinate-spaces-world.svg' | relative_url }}?v=7){: width="720" height="310" .w-100 }

**In:** Local **(1, 1, 0)** → **Model** → **Out:** World **(4, 1, 0)**.

The model matrix places the square three units to the right. For this simple move, we just add 3 to X. In matrix form, we write a position as a vertical column and add a fourth entry, **1**, so that the matrix can include a move as well as a turn or a change of size.

~~~text
    Model matrix         Local position     World position
    [ 1  0  0  3 ]       [ 1 ]              [ 4 ]
    [ 0  1  0  0 ]   ×   [ 1 ]          =   [ 1 ]
    [ 0  0  1  0 ]       [ 0 ]              [ 0 ]
    [ 0  0  0  1 ]       [ 1 ]              [ 1 ]
~~~

Read the first row across: `1×1 + 0×1 + 0×0 + 3×1 = 4`. The other rows keep Y, Z, and the fourth entry unchanged.

## 3. View space: Where you stand and where you look

Imagine walking around a room. The table and chairs stay where they are. Take a step and their positions **relative to you** change. Stand still and turn your head, and they change again: a chair that was straight ahead might now be to your left.

The camera works the same way. Its **position** sets the starting point, and its **orientation** sets what counts as right, up, and forward. The View matrix handles both without moving any object in the world.

![A 3D view of camera-relative axes; the gold corner is right, up, and ahead along negative Z]({{ '/assets/img/vulkan-coordinate-spaces-view.svg' | relative_url }}?v=5){: width="720" height="310" .w-100 }

### Move the origin: Where is the point relative to the camera?

Start with the camera position `C` and a point `P` on an object, both measured from the **world origin**. To measure from the camera instead, subtract `C`:

~~~text
C − C = (0, 0, 0)      camera becomes the origin
P − C                  arrow from the camera to the point
~~~

For our gold corner, `P − C = (4, 1, 0) − (3, 0, 4) = (1, 1, −4)`. If you want the arrow pointing back toward the camera, reverse the subtraction: `C − P = (−1, −1, 4)`. The rule is **destination minus starting point**.

This step changes **where we measure from**, not **which way we're looking**. The offset is still expressed along the world's axes.

### Set the camera's orientation: Which way are we looking?

Imagine aiming the camera at a **chair** while also drawing a **table**. The chair is the **target**: it sets the camera's direction. The table is just another object in the scene. Drawing it doesn't turn the camera toward it.

If we use `lookAt`, we give it the camera position `C`, the chosen target `T`, and an **up hint** (usually world up). The camera axes come from:

~~~text
forward  = normalize(T − C)
right    = normalize(cross(forward, up_hint))
up       = cross(right, forward)
backward = −forward
~~~

Notice the difference: `P − C` is an **offset we calculate for each point**. `T − C` is used to find **one direction shared by the whole shot**. We normalize the latter because the camera should face the same way whether the target is near or far. The cross products give perpendicular directions, and the up hint must not be parallel to forward.

### Measure the point along the camera's axes

Now we have both pieces: the point's offset `P − C` and the camera's right, up, and backward directions. The View matrix measures the offset along each of those directions. Each measurement is a **dot product**: it tells you how much of the offset points along that axis.

In the first shot, the camera faces world **−Z** with world **+Y** up. The camera's axes line up with the world's, so the view-space position is still **(1, 1, −4)**: one unit right, one up, and four ahead.

Now **turn 90° to the right** without taking a step. The offset `P − C` hasn't changed, but the camera now faces world **+X**, and its right points along world **+Z**. The same corner reads **(−4, 1, −1)** in view space: four units left, one up, and one ahead.

A **45° downward tilt** works the same way. The right axis stays put while up and backward tilt. A point that was equally far down and forward before the tilt now has view-space Y equal to zero. It's straight ahead only if it also has no left or right offset. The tilt is already built into the axes; it isn't a separate entry in the matrix.

View space tells us where a point is relative to the camera, **even if it's outside the shot**. Projection sets how wide the shot is and where the near and far limits are. Next we'll use the original view-space position, **(1, 1, −4)**.

## 4. Clip space: Choose how the camera sees

View space tells us where a point is relative to the camera, but it doesn't tell us what fits in the shot or whether distant objects should look smaller. The **projection matrix** makes those choices. Two common options are **orthographic** and **perspective** projection. Both produce clip coordinates **(x, y, z, w)**, but they use the fourth number differently.

### Orthographic projection: Keep size independent of distance

An orthographic camera sees a **box**. The near and far faces are the same size, so the shot is just as wide at the back as it is at the front. Move a square straight away from the camera and it stays the same size on screen, as long as it remains inside the box. That's useful for a CAD front view or a map where you want to compare sizes without perspective making one object look smaller.

![Two equal rectangles at depths 4 and 7, shown with parallel sight lines. They have the same apparent size in the orthographic camera image.]({{ '/assets/img/vulkan-coordinate-spaces-orthographic.svg' | relative_url }}?v=1){: width="720" height="310" .w-100 }

For a viewing box centered on the camera's line of sight, let $a$ and $b$ be its **half-width** and **half-height**, and let $n$ and $f$ be the **near and far distances**. The point's view-space position is $(x_v,y_v,z_v)$, and its forward distance is $d=-z_v$.

$$
\begin{pmatrix}
1/a & 0 & 0 & 0 \\
0 & 1/b & 0 & 0 \\
0 & 0 & -1/(f-n) & -n/(f-n) \\
0 & 0 & 0 & 1
\end{pmatrix}
\begin{pmatrix}
x_v \\ y_v \\ z_v \\ 1
\end{pmatrix}
=
\begin{pmatrix}
x_v/a \\
y_v/b \\
(d-n)/(f-n) \\
1
\end{pmatrix}
$$

- **X and Y:** Divide by the box's half-width and half-height. Neither row uses depth.
- **Z:** Subtract the near distance from $d$, then divide by the distance between the planes. This maps the near plane to zero and the far plane to one.
- **W:** Stays at one, so the later divide changes nothing.

Only the Z row uses $z_v$. Move a rectangle straight away from the camera, and its depth changes while its position and size in the image stay the same.

### Perspective projection: Make distant objects look smaller

![Two equal rectangles in a 3D scene, red at depth 4 and yellow at depth 7. The yellow rectangle appears smaller in the camera image.]({{ '/assets/img/vulkan-coordinate-spaces-clip.svg' | relative_url }}?v=11){: width="720" height="310" .w-100 }

The two rectangles have the same width and height. The red rectangle is **4 units ahead** of the camera and the yellow one is **7 units ahead**. Why does the yellow rectangle take up less of the image? Start with how wide the camera can see at each distance.

#### 1. Field of view sets the size of the shot

Our camera has a **90° vertical field of view**. That's **45° above** its center line and **45° below**. At a distance `d` ahead of the camera, simple triangle math gives us:

~~~text
Half the height of the shot = d × tan(vertical FOV / 2)
Half the width of the shot  = half the height × aspect ratio
~~~

The **aspect ratio** is image width divided by image height. Our image is square, so the ratio is 1. And because `tan(45°) = 1`, both half-sizes are **4 units at depth 4** and **7 units at depth 7**. The farther rectangle is the same size, but it takes up less of the wider shot.

#### 2. Turn the camera-relative point into clip coordinates

The GPU needs **four clip coordinates**. For the gold corner, view space gives us **(1, 1, −4)**: one unit right, one up, and four ahead. We use **d = −z_view = 4** for its positive forward distance.

~~~text
scale  = 1 / tan(vertical FOV / 2)

x_clip = x_view × scale / aspect ratio
y_clip = y_view × scale
w_clip = d

z_clip = far × (d − near) / (far − near)
~~~

- **X and Y** carry the field-of-view and aspect-ratio adjustments. At **90°** on a square image, both scale factors are 1, so the corner's X and Y stay at **1**.
- **W** carries the forward distance, **4**. Dividing by it later accounts for the shot getting wider with distance.
- **Z** handles the near and far limits, not the size of the shot. The depth formula gives **0 at the near plane** and **far at the far plane**. Since W equals the forward distance, those become **0 and 1** after the divide. With near = 1 and far = 7, our corner gets **7 × (4 − 1) / (7 − 1) = 3.5**.

Putting those together, the gold corner's clip position is **(1, 1, 3.5, 4)**.

#### 3. Clip triangles to the shot

Imagine moving the square to the right until half of it sticks out of the camera's shot. You still see the half that's inside. The GPU calls this **clipping**: it cuts away the part outside the shot.

Vulkan does this one triangle at a time, not one object at a time. A triangle completely outside the shot draws nothing. A triangle crossing an edge is trimmed at that edge. A triangle completely inside is left alone. The same idea applies when a triangle crosses the near or far plane.

An orthographic camera's viewing region is a **box**. A perspective camera's viewing region **gets wider farther away**. The two projections express those different shapes in clip coordinates, so Vulkan can use the same checks for both:

~~~text
Left and right:   −w ≤ x ≤ w
Bottom and top:   −w ≤ y ≤ w
Near and far:      0 ≤ z ≤ w
~~~

Our gold corner is at **(1, 1, 3.5, 4)**. Its X and Y are between **−4 and 4**, and its Z is between **0 and 4**, so the corner is inside the shot. Now that we know the corner is inside the shot, we can divide by W to find its position relative to the frame.

#### 4. Divide by W

Once the GPU has clipped the geometry to the shot, it divides the first three clip coordinates by W:

$$
\begin{pmatrix}
x_{\mathrm{ndc}} \\
y_{\mathrm{ndc}} \\
z_{\mathrm{ndc}}
\end{pmatrix}
=
\begin{pmatrix}
x_{\mathrm{clip}}/w_{\mathrm{clip}} \\
y_{\mathrm{clip}}/w_{\mathrm{clip}} \\
z_{\mathrm{clip}}/w_{\mathrm{clip}}
\end{pmatrix}
$$

The result is in **normalized device coordinates**, or **NDC**. X and Y are now measured relative to the frame, not in pixels. Here's what happens if we keep the corner one unit right and one up, but move it farther away:

| Distance ahead | Clip position | After dividing by W |
| --- | --- | --- |
| 4 units | (1, 1, 3.5, 4) | (1/4, 1/4, 0.875) |
| 7 units | (1, 1, 7, 7) | (1/7, 1/7, 1) |

At depth 4, the corner is a **quarter** of the way from the center to the top and right edges. At depth 7, it's only a **seventh** of the way. The same divide applies to widths and heights: the yellow rectangle appears **4/7 as wide and 4/7 as tall** as the red rectangle.

## 5. Screen space: Put the shot in a window

After clipping and dividing by W, we know where each corner sits **relative to the shot**. We can say it's near the center or close to the top-right edge, but we don't yet know where it lands in the image we're drawing into.

![A smaller viewport window inside the full render target, with the projected square drawn inside it]({{ '/assets/img/vulkan-coordinate-spaces-screen.svg' | relative_url }}?v=6){: width="720" height="310" .w-100 }

The **viewport** is the rectangular window where we put the shot. If the viewport fills the whole image, the shot fills the image too. If we make the viewport smaller or move it to one side, the same shot scales or moves with it. Nothing in the 3D scene has to change.

Our examples treat positive Y as up. Vulkan framebuffer rows increase downward, so the tutorial uses a **negative viewport height** to make positive Y in the shot map upward in the image.

Once the corners are placed in that window, the GPU can work out which pixels each triangle covers.

## Reading Model, View, and Projection together

~~~text
clipPosition = Projection × View × Model × localPosition
~~~

With column positions, read from right to left: **place the object**, **measure it from the camera**, then **prepare it for clipping and perspective**. The GPU clips, divides by w, and maps the result to the viewport after that. The matrices are separate because the object, the camera, and the lens can change independently.

**Model** uses the entries $m_{ij}$ to turn or scale the object's axes, and the last column $(t_x,t_y,t_z)$ to place the object in the world.

$$
M =
\begin{pmatrix}
m_{xx} & m_{xy} & m_{xz} & t_x \\
m_{yx} & m_{yy} & m_{yz} & t_y \\
m_{zx} & m_{zy} & m_{zz} & t_z \\
0 & 0 & 0 & 1
\end{pmatrix}
$$

Each row calculates one output coordinate. For example, the first row gives $x_{\mathrm{world}} = m_{xx}x_{\mathrm{local}} + m_{xy}y_{\mathrm{local}} + m_{xz}z_{\mathrm{local}} + t_x$.

**View** is also a full 4×4 matrix. It takes a point in world coordinates and measures it from the camera, along the camera's own axes.

$$
V =
\begin{pmatrix}
r_x & r_y & r_z & t_r \\
u_x & u_y & u_z & t_u \\
b_x & b_y & b_z & t_b \\
0 & 0 & 0 & 1
\end{pmatrix}
$$

- **$(r_x,r_y,r_z)$** is the camera's **right** direction, expressed along the world's X, Y, and Z axes. This row gives the point's view-space X.
- **$(u_x,u_y,u_z)$** is the camera's **up** direction in world coordinates. This row gives view-space Y.
- **$(b_x,b_y,b_z)$** is the camera's **backward** direction in world coordinates. This row gives view-space Z. Points ahead have negative Z because the camera looks along its own negative Z axis.
- **$t_r$, $t_u$, and $t_b$** are offsets that make the camera the origin. To get each offset, measure the camera's world position along that row's direction and negate it. For example, with camera position $(c_x,c_y,c_z)$, the first offset is $t_r = -(r_xc_x + r_yc_y + r_zc_z)$. The other two use the up and backward directions in the same way.
- The **bottom row** copies the input's fourth component unchanged. For a position, that's the $1$ that lets the translation column add those offsets.

For example, the first row gives $x_{\mathrm{view}} = r_x(x_{\mathrm{world}}-c_x) + r_y(y_{\mathrm{world}}-c_y) + r_z(z_{\mathrm{world}}-c_z)$. In other words, find the offset from the camera, then measure how much of it points to the camera's right.

All three matrices are **4×4**. Each takes a **four-entry column** and returns another four-entry column, so Model's output fits into View, and View's output fits into Projection.

**Perspective projection** takes the view-space coordinates $(x_v,y_v,z_v)$ and prepares them for clipping and the divide by W:

$$
P =
\begin{pmatrix}
s_x & 0 & 0 & 0 \\
0 & s_y & 0 & 0 \\
0 & 0 & -a & -b \\
0 & 0 & -1 & 0
\end{pmatrix}
$$

- $s_y = 1/\tan(\theta/2)$, where $\theta$ is the vertical field of view. $s_x$ is $s_y$ divided by the image's aspect ratio.
- $a$ and $b$ come from the near distance $n$ and far distance $f$: $a=f/(f-n)$ and $b=fn/(f-n)$. They set the depth limits, not the field of view.
- The last row makes $w_{\mathrm{clip}}=-z_v$, the distance ahead of the camera in our convention.

So the four clip coordinates are **X scaled by $s_x$**, **Y scaled by $s_y$**, **depth mapped to $-az_v-b$**, and **W set to $-z_v$**. The zeros and ones above are fixed parts of the matrix layouts, not specific object or camera settings.

That's the setup for the uniform-buffer chapter: the geometry keeps its local coordinates, while the shader gets the current transforms separately.
